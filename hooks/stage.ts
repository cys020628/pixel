// The pixel stage: the only part drawn as a Raster. Two pixels per cell (half blocks),
// so a `cols` x `rows` stage is a cols x 2*rows picture plus one row of name labels.
// A Raster cell holds one width-1 character: only ASCII text goes here.

import { agentColor, C } from './theme'

export type Activity = 'read' | 'edit' | 'run' | 'search' | 'web' | 'other'
export type Mood = 'idle' | 'sleep' | 'thinking' | 'asking' | 'spawn' | 'success' | 'error' | 'done' | Exclude<Activity, 'other'>
export type Minion = {
  num: number
  label: string
  state: 'working' | 'waiting' | 'done' | 'failed'
  doing?: Activity
  born: number
  ended?: number
  error: boolean
}
export type Scene = { mood: Mood; minions: Minion[] }

/** How long a finished subagent stays: it cheers, then walks off. */
export const LEAVE_AFTER = 4000
export const GONE_AFTER = 5500

const NIGHT = 0x070a14
const TEXT = 0xe6edf3
const WHITE = 0xffffff
const INK = 0x14141a
const OUTLINE = 0x4a2316
const BODY = 0xd97757
const BODY_HI = 0xef9f82
const BODY_LO = 0xb35c3f
const EYE = 0x1a1210
const PAPER = 0xe9e4d6
const METAL = 0x4a5368
const SCREEN = 0x0b0f16
const NONE = -1
const TERM_DEFAULT = 0x01000000 // "the terminal's default color" in a Raster cell

const MAIN_X = 7 // center of the big character
const PROP_X = 14 // where its desk, book or terminal stands
const MINIONS_X = 26
const SLOT = 8

export const mix = (a: number, b: number, t: number) => {
  t = Math.max(0, Math.min(1, t))
  const ch = (s: number) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t)
  return (ch(16) << 16) | (ch(8) << 8) | ch(0)
}
/** A stable scatter in [0, 1) for scenery. */
const noise = (n: number) => {
  const v = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return v - Math.floor(v)
}

type Buf = { w: number; h: number; ch: Uint32Array; fg: Uint32Array; top: Int32Array; bot: Int32Array }
const mkBuf = (w: number, h: number): Buf => ({
  w, h,
  ch: new Uint32Array(w * h), fg: new Uint32Array(w * h),
  top: new Int32Array(w * h).fill(NONE), bot: new Int32Array(w * h).fill(NONE),
})
const px = (b: Buf, x: number, y: number, color: number) => {
  x = Math.round(x); y = Math.round(y)
  if (x < 0 || x >= b.w || y < 0 || y >= b.h * 2) return
  const i = (y >> 1) * b.w + x
  if (y & 1) b.bot[i] = color
  else b.top[i] = color
}
const rect = (b: Buf, x: number, y: number, w: number, h: number, c: number) => {
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) px(b, x + i, y + j, c)
}
const text = (b: Buf, x: number, row: number, s: string, fg: number) => {
  if (row < 0 || row >= b.h) return
  for (const c of s) {
    if (x >= 0 && x < b.w) {
      const i = row * b.w + x
      b.ch[i] = c.charCodeAt(0) < 128 ? c.charCodeAt(0) : 63
      b.fg[i] = fg
    }
    x++
  }
}
/** `#` and friends in `rows` are pixels colored by `palette`; anything else is left alone. */
const sprite = (b: Buf, x: number, y: number, rows: readonly string[], palette: Record<string, number>) => {
  rows.forEach((row, j) => {
    for (let i = 0; i < row.length; i++) {
      const c = palette[row[i] as string]
      if (c !== undefined) px(b, x + i, y + j, c)
    }
  })
}
const encode = (b: Buf): string => {
  const words = new Uint32Array(b.w * b.h * 3)
  for (let i = 0; i < b.w * b.h; i++) {
    const t = b.top[i] as number
    const u = b.bot[i] as number
    let cp = 0x20, fg = TEXT, bg = TERM_DEFAULT
    if (b.ch[i]) {
      cp = b.ch[i] as number; fg = b.fg[i] as number
      if (t !== NONE) bg = t
    } else if (t !== NONE) {
      cp = 0x2580; fg = t // upper half block: fg is the top pixel, bg the bottom one
      if (u !== NONE) bg = u
    } else if (u !== NONE) {
      cp = 0x2584; fg = u
    }
    words[i * 3] = cp; words[i * 3 + 1] = fg; words[i * 3 + 2] = bg
  }
  return (new Uint8Array(words.buffer) as Uint8Array & { toBase64(): string }).toBase64()
}

const HERO = [
  '...######...',
  '..#hhhhhh#..',
  '.#oooooooo#.',
  '.#oooooooo#.',
  '.#oooooooo#.',
  '.#ssssssss#.',
  '..########..',
]
const BUDDY = [
  '.hhhhh.',
  'ooooooo',
  'ooooooo',
  'ooooooo',
  '.sssss.',
]

/** The color the sky leans to in each mood. */
const SKY: Record<Mood, number> = {
  idle: 0x1b2440, sleep: 0x10142a, thinking: 0x2b2352, asking: 0x40351a, read: 0x163760, edit: 0x46301a,
  run: 0x13402c, search: 0x0f3c44, web: 0x1a2f66, spawn: 0x3a2060, success: 0x17442c, error: 0x561a20, done: 0x3b2c5e,
}

type Particle = { x: number; y: number; vx: number; vy: number; g: number; life: number; max: number; c: number }

export const createStage = () => {
  const parts: Particle[] = []
  let frame = 0
  let scroll = 0
  let jumpStart = 0
  let tone = SKY.idle
  let headY = 8

  const emit = (x: number, y: number, vx: number, vy: number, g: number, life: number, c: number) => {
    parts.push({ x, y, vx, vy, g, life, max: life, c })
    if (parts.length > 200) parts.shift()
  }

  /** Sky, stars, moon, a city and the floor. `gy` is the line the characters stand on. */
  const scenery = (b: Buf, gy: number) => {
    const W = b.w
    const H = b.h * 2
    for (let y = 0; y < gy; y++) {
      const band = Math.floor((y / gy) * 5) / 5
      const c = mix(mix(NIGHT, tone, 0.15 + band), 0x8aa0d0, band * band * 0.22) // glow at the horizon
      for (let x = 0; x < W; x++) px(b, x, y, c)
    }
    for (let i = 0; i < Math.floor(W / 4); i++) {
      const sx = Math.floor(noise(i) * W)
      const sy = Math.floor(noise(i + 91) * Math.max(1, gy - 9))
      const tw = (Math.sin(frame * 0.07 + i * 1.9) + 1) / 2
      px(b, sx, sy, mix(tone, 0xdfe8ff, 0.2 + 0.6 * tw))
    }
    const mx = Math.min(18, W - 5) // left of the helpers, clear of what they hold up
    sprite(b, mx, 1, ['.mm.', 'mmmn', 'mmnm', '.nm.'], { m: 0xf2ecd0, n: 0xcfc7a4 })

    // skyline, far and dim so the characters stay in front
    const wall = mix(NIGHT, tone, 0.45)
    const span = Math.floor(scroll)
    for (let x = 0; x < W; x++) {
      const at = x + span
      const block = Math.floor(at / 6)
      if (at % 6 === 5) continue // gap between towers
      const tall = 3 + Math.floor(noise(block) * Math.max(3, Math.min(8, gy - 8)))
      for (let y = gy - tall; y < gy; y++) px(b, x, y, wall)
      for (let y = gy - tall + 1; y < gy - 1; y += 2) {
        if (at % 2 !== 0) continue
        const seed = at * 31 + y * 17
        if (noise(seed) < 0.16 && noise(seed + Math.floor(frame / 45)) > 0.15) px(b, x, y, mix(wall, 0xffd27a, 0.55))
      }
    }

    rect(b, 0, gy, W, 1, mix(tone, 0x9aa6c4, 0.45))
    rect(b, 0, gy + 1, W, H - gy - 1, mix(NIGHT, tone, 0.2))
    for (let x = 0; x < W; x++) if ((x + span * 3) % 7 < 2) px(b, x, gy + 1, mix(NIGHT, tone, 0.6))
  }

  /** What the big character is working on, standing to its right. */
  const prop = (b: Buf, mood: Mood, gy: number) => {
    const x = PROP_X
    if (mood === 'edit') {
      // a monitor on a desk, code being typed into it
      rect(b, x, gy - 11, 11, 8, METAL)
      rect(b, x + 1, gy - 10, 9, 6, SCREEN)
      const tones = [0xb48cff, C.done, C.read]
      const typed = (frame >> 1) % 22
      for (let l = 0; l < 3; l++) {
        const len = Math.max(0, Math.min(7 - l, typed - l * 7))
        rect(b, x + 2 + (l === 1 ? 1 : 0), gy - 9 + l * 2, len, 1, tones[l] as number)
      }
      rect(b, x + 4, gy - 3, 3, 1, METAL)
      rect(b, x - 1, gy - 2, 13, 1, 0x8a6a45)
      px(b, x, gy - 1, 0x5e4730); px(b, x + 10, gy - 1, 0x5e4730)
    } else if (mood === 'read') {
      // an open book with a page turning
      const y = gy - 9 + (Math.sin(frame * 0.12) > 0.5 ? 1 : 0)
      rect(b, x - 1, y, 11, 7, 0x8f3f3a)
      rect(b, x, y, 4, 6, PAPER)
      rect(b, x + 5, y, 4, 6, PAPER)
      for (let l = 0; l < 3; l++) {
        rect(b, x + 1, y + 1 + l * 2, 2, 1, 0x8d8779)
        rect(b, x + 6, y + 1 + l * 2, l === 2 ? 1 : 2, 1, 0x8d8779)
      }
      const flip = (frame % 30) - 22
      if (flip >= 0) rect(b, x + 7 - flip, y - 1, 1, 6, WHITE)
      rect(b, x, y + ((frame >> 1) % 6), 4, 1, mix(PAPER, C.read, 0.6))
    } else if (mood === 'run') {
      // a terminal window printing
      rect(b, x, gy - 11, 11, 10, SCREEN)
      rect(b, x, gy - 11, 11, 1, METAL)
      px(b, x + 1, gy - 11, 0xff5f56); px(b, x + 3, gy - 11, 0xffbd2e); px(b, x + 5, gy - 11, 0x27c93f)
      const line = frame >> 3
      for (let l = 0; l < 3; l++) {
        const len = 3 + Math.floor(noise(line + l) * 6)
        rect(b, x + 1, gy - 9 + l * 2, len, 1, l === 2 ? C.done : mix(SCREEN, C.done, 0.5))
      }
      if ((frame >> 2) % 2 === 0) rect(b, x + 1, gy - 3, 2, 1, TEXT)
      px(b, x + 1, gy - 1, METAL); px(b, x + 9, gy - 1, METAL)
    } else if (mood === 'search') {
      // a magnifying glass sweeping over pages
      for (const [dx, dy] of [[1, 3], [5, 1]] as const) {
        rect(b, x + dx, gy - 9 + dy, 5, 6 - dy, mix(PAPER, NIGHT, 0.35))
        rect(b, x + dx + 1, gy - 8 + dy, 3, 1, mix(PAPER, NIGHT, 0.6))
      }
      const lx = x + 2 + Math.round(Math.sin(frame * 0.13) * 3)
      const ly = gy - 9 + Math.round(Math.cos(frame * 0.21))
      sprite(b, lx, ly, [
        '.rrr..',
        'rgggr.',
        'rgwgr.',
        'rgggr.',
        '.rrrk.',
        '....kk',
      ], { r: 0xcbd3e6, g: mix(C.read, NIGHT, 0.35), w: WHITE, k: 0x9c7a52 })
    } else if (mood === 'web') {
      // a turning globe
      const cx = x + 5, cy = gy - 7
      for (let dy = -4; dy <= 4; dy++)
        for (let dx = -4; dx <= 4; dx++) {
          if (dx * dx + dy * dy > 18) continue
          const land = noise(Math.floor((dx + 40 + frame * 0.25) / 3) * 13 + Math.floor((dy + 4) / 2)) > 0.6
          px(b, cx + dx, cy + dy, land ? mix(C.done, NIGHT, 0.2) : mix(C.read, NIGHT, Math.max(0, (dx + dy) / 14)))
        }
      const orbit = frame * 0.14
      px(b, cx + Math.cos(orbit) * 6, cy + Math.sin(orbit) * 2, WHITE)
    } else if (mood === 'spawn') {
      // a ring a helper comes out of
      for (let i = 0; i < 22; i++) {
        const a = (i / 22) * Math.PI * 2 + frame * 0.2
        px(b, x + 5 + Math.cos(a) * 4, gy - 6 + Math.sin(a) * 5, mix(0xb48cff, WHITE, i / 44))
      }
      if (frame % 3 === 0) emit(x + 5, gy - 6, (Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.8, 0, 10, 0xd9c4ff)
    }
  }

  const hero = (b: Buf, gy: number, mood: Mood, now: number) => {
    const jt = (now - jumpStart) / 420
    const jumpPx = jt >= 0 && jt < 1 ? Math.round(Math.sin(jt * Math.PI) * 3) : 0
    const stroll = mood === 'idle' ? Math.round(Math.sin(frame * 0.025) * 2) : 0
    const walking = mood === 'idle' && Math.abs(Math.cos(frame * 0.025)) > 0.55
    const shake = mood === 'error' ? ((frame >> 1) % 2 ? 1 : -1) : 0
    const bob = mood === 'sleep' || mood === 'thinking' || mood === 'asking' ? (Math.sin(frame * 0.12) > 0.4 ? 1 : 0) : 0
    const dance = mood === 'done' ? Math.round(Math.sin(frame * 0.45)) : 0
    const ox = MAIN_X - 6 + stroll + shake + dance
    const oy = gy - 9 - jumpPx + bob
    headY = oy

    const sw = Math.max(4, 10 - jumpPx * 2)
    rect(b, ox + 6 - Math.round(sw / 2), gy, sw, 1, NIGHT) // shadow
    sprite(b, ox, oy, HERO, { '#': OUTLINE, h: BODY_HI, o: BODY, s: BODY_LO })

    const step = walking || mood === 'run' ? (frame >> (mood === 'run' ? 1 : 2)) % 2 : -1
    rect(b, ox + 3, oy + 7, 2, step === 0 ? 1 : 2, BODY_LO)
    rect(b, ox + 7, oy + 7, 2, step === 1 ? 1 : 2, BODY_LO)

    // arms: one move per mood
    const beat = (frame >> 1) % 2
    let l = 0, r = 0
    if (mood === 'edit' || mood === 'run') { l = beat ? -1 : 0; r = beat ? 0 : -1 }
    else if (mood === 'success' || mood === 'spawn') { l = mood === 'spawn' ? 0 : -3; r = -3 }
    else if (mood === 'done') { l = beat ? -3 : -1; r = beat ? -1 : -3 }
    else if (mood === 'thinking') r = -2
    else if (mood === 'asking') r = (frame >> 2) % 2 ? -3 : -2
    else if (mood === 'read' || mood === 'search') r = 1
    else if (mood === 'error') { l = 1; r = 1 }
    rect(b, ox, oy + 3 + l, 1, 2, BODY)
    rect(b, ox + 11, oy + 3 + r, 1, 2, BODY)

    // eyes look at the work
    const blink = mood === 'sleep' || frame % 75 < 3
    let ex = 0, ey = 3
    if (mood === 'read') ex = Math.round(Math.sin(frame * 0.2))
    else if (mood === 'edit' || mood === 'run' || mood === 'search' || mood === 'web' || mood === 'spawn') ex = 1
    else if (mood === 'thinking') { ex = 1; ey = 2 }
    else if (mood === 'idle') ex = Math.round(Math.cos(frame * 0.025))
    const lx = ox + 4 + Math.min(0, ex)
    const rx = ox + 7 + Math.max(0, ex)
    for (const x of [lx + Math.max(0, ex), rx + Math.min(0, ex)]) {
      if (mood === 'error') rect(b, x - 1, oy + 3, 2, 2, C.error)
      else if (mood === 'success' || mood === 'done') { px(b, x - 1, oy + 4, EYE); px(b, x, oy + 3, EYE); px(b, x + 1, oy + 4, EYE) }
      else if (blink) px(b, x, oy + 4, EYE)
      else rect(b, x, oy + ey, 1, 2, EYE)
    }
  }

  const bubble = (b: Buf, mood: Mood) => {
    const s = mood === 'thinking' ? '.'.repeat(1 + ((frame >> 3) % 3)).padEnd(3, ' ')
      : mood === 'asking' ? ' ? '
      : mood === 'error' ? ' ! '
      : ''
    if (!s) return
    const x = MAIN_X + 2
    const row = Math.max(0, Math.floor(headY / 2) - 2)
    const bg = mood === 'error' ? 0xffd6d6 : mood === 'asking' ? 0xffe9a8 : TEXT
    rect(b, x, row * 2, s.length + 2, 2, bg)
    text(b, x + 1, row, s, INK)
    px(b, x, row * 2 + 2, bg)
  }

  /** A subagent: its color, its face, and a small tool over its head for what it does. */
  const buddy = (b: Buf, slotX: number, gy: number, m: Minion, now: number) => {
    const color = agentColor(m.num)
    const enter = Math.min(1, (now - m.born) / 900)
    const gone = m.ended === undefined ? 0 : Math.max(0, (now - m.ended - LEAVE_AFTER) / (GONE_AFTER - LEAVE_AFTER))
    const moving = enter < 1 || gone > 0
    const x = Math.round(enter < 1 ? b.w + (slotX - b.w) * enter : slotX + (b.w - slotX) * gone)
    const beat = (frame >> 1) % 2
    const hop = m.state === 'done' && !moving ? Math.round(Math.abs(Math.sin(frame * 0.28)) * 2)
      : moving ? beat
      : m.state === 'working' && ((frame >> 3) + m.num) % 4 === 0 ? 1
      : 0
    const sit = m.state === 'waiting' || m.state === 'failed' ? 1 : 0
    const y = gy - 7 - hop + sit

    const body = m.error || m.state === 'failed' ? mix(color, C.error, 0.75) : color
    rect(b, x + 1, gy, 5, 1, NIGHT)
    sprite(b, x, y + 1, BUDDY, { h: mix(body, WHITE, 0.35), o: body, s: mix(body, NIGHT, 0.3) })
    if (!sit) {
      const feet = mix(body, NIGHT, 0.45)
      if (!moving || beat) px(b, x + 1, y + 6, feet)
      if (!moving || !beat) px(b, x + 5, y + 6, feet)
    }
    px(b, x + 3, y, mix(body, NIGHT, 0.35))
    px(b, x + 3, y - 1, m.state === 'working' && (frame >> 2) % 3 !== 0 ? WHITE : mix(body, WHITE, 0.3))
    if (m.state === 'failed') {
      for (const ex of [x + 1, x + 4]) { px(b, ex, y + 2, INK); px(b, ex + 1, y + 3, INK) }
    } else if (m.state === 'waiting' || (frame + m.num * 23) % 60 < 3) {
      rect(b, x + 1, y + 3, 2, 1, INK); rect(b, x + 4, y + 3, 2, 1, INK)
    } else {
      rect(b, x + 2, y + 2, 1, 2, INK); rect(b, x + 4, y + 2, 1, 2, INK)
    }
    if (moving) return

    // over the head
    const ix = x + 1, iy = y - 7
    if (m.state === 'done') sprite(b, ix, iy + 1, ['....g', '...g.', 'g.g..', '.g...'], { g: C.done })
    else if (m.state === 'failed') sprite(b, ix, iy + 1, ['r...r', '.r.r.', '..r..', '.r.r.', 'r...r'], { r: C.error })
    else if (m.state === 'waiting') {
      for (let i = 0; i < 3; i++) px(b, ix + i * 2, iy + 3, (frame >> 3) % 3 === i ? C.edit : mix(C.edit, NIGHT, 0.55))
    } else if (m.doing === 'read') {
      sprite(b, ix, iy + 1, ['pp.pp', 'pl.lp', 'pp.pp', 'cc.cc'], { p: PAPER, l: 0x8d8779, c: 0x8f3f3a })
      if (beat) px(b, ix + 2, iy + 1, WHITE)
    } else if (m.doing === 'edit') {
      sprite(b, ix + (beat ? 1 : 0), iy, ['...ee', '..yy.', '.yy..', 'ww...', 'k....'], { e: 0xff8a8a, y: C.edit, w: PAPER, k: 0x222222 })
    } else if (m.doing === 'run') {
      rect(b, ix - 1, iy + 1, 7, 4, SCREEN)
      px(b, ix, iy + 2, C.done); px(b, ix + 1, iy + 3, C.done)
      if ((frame >> 2) % 2 === 0) rect(b, ix + 3, iy + 3, 2, 1, C.done)
    } else if (m.doing === 'search' || m.doing === 'web') {
      const sway = m.doing === 'search' ? Math.round(Math.sin(frame * 0.2)) : 0
      if (m.doing === 'search') sprite(b, ix + sway, iy, ['.rr..', 'r..r.', 'r..r.', '.rr..', '...rr'], { r: 0xdde4f5 })
      else {
        sprite(b, ix, iy + 1, ['.ooo.', 'ooooo', 'ooooo', '.ooo.'], { o: C.read })
        px(b, ix + ((frame >> 2) % 5), iy + 2, C.done); px(b, ix + (((frame >> 2) + 2) % 5), iy + 3, C.done)
      }
    } else {
      // thinking: a spark that breathes
      const big = (frame >> 3) % 2
      sprite(b, ix, iy + 1, big ? ['..s..', '..s..', 'sswss', '..s..', '..s..'] : ['.....', '..s..', '.sws.', '..s..'], { s: mix(color, WHITE, 0.4), w: WHITE })
    }
  }

  return {
    jump() { jumpStart = Date.now() },

    burst(c: number, n: number, spd = 0.9) {
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2
        const s = spd * (0.4 + Math.random())
        emit(MAIN_X, headY, Math.cos(a) * s, Math.sin(a) * s - 0.4, 0.05, 16, c)
      }
    },

    step() {
      frame++
      for (const p of parts) { p.x += p.vx; p.y += p.vy; p.vy += p.g; p.life-- }
      for (let i = parts.length - 1; i >= 0; i--) if ((parts[i]?.life ?? 0) <= 0) parts.splice(i, 1)
    },

    /** The encoded cells of a `cols` x `rows` Raster; the last row carries the names. */
    cells(cols: number, rows: number, scene: Scene, now: number): string {
      const b = mkBuf(cols, rows)
      const { mood } = scene
      const sky = rows - 1
      const gy = 2 * sky - 2
      tone = mix(tone, SKY[mood], 0.08)
      if (mood === 'run') scroll += 0.35

      // too narrow for a desk and helpers side by side: the helpers win
      const cramped = cols < 44 && scene.minions.length > 0
      scenery(b, gy)
      hero(b, gy, mood, now)
      if (!cramped) prop(b, mood, gy)
      bubble(b, mood)

      if (mood === 'sleep')
        for (let i = 0; i < 2; i++) {
          const t = (frame / 24 + i / 2) % 1
          text(b, MAIN_X + 4 + Math.round(t * 5), Math.max(0, Math.floor((headY - 1 - t * 7) / 2)), t > 0.5 ? 'Z' : 'z', mix(TEXT, tone, t * 0.6))
        }
      if (mood === 'error' && frame % 4 === 0) emit(MAIN_X + 4, headY + 1, 0.15, 0.1, 0.05, 10, 0x6cb6ff)
      if (mood === 'run' && frame % 3 === 0) emit(MAIN_X - 4, gy - 1, -0.5, -0.15, 0.01, 9, 0x9aa6c4)
      if (mood === 'done' && frame % 2 === 0)
        emit(Math.random() * 24, 0, (Math.random() - 0.5) * 0.3, 0.5, 0.02, 22, agentColor(1 + Math.floor(Math.random() * 6)))

      text(b, MAIN_X - 2, sky, 'main', C.main)

      // subagents line up to the right; working ones keep a place when not all fit
      const start = cramped ? MAIN_X + 9 : MINIONS_X
      let fit = Math.max(0, Math.floor((cols - start + 1) / SLOT))
      if (scene.minions.length > fit) fit = Math.max(0, Math.floor((cols - start - 3) / SLOT))
      const chosen = [...scene.minions]
        .sort((a, z) => Number(a.ended !== undefined) - Number(z.ended !== undefined) || a.num - z.num)
        .slice(0, fit)
        .sort((a, z) => a.num - z.num)
      chosen.forEach((m, i) => {
        const x = start + i * SLOT
        buddy(b, x, gy, m, now)
        if (m.ended === undefined || now - m.ended < LEAVE_AFTER) text(b, x, sky, m.label.slice(0, SLOT - 1), agentColor(m.num))
      })
      const hidden = scene.minions.length - chosen.length
      if (hidden > 0) text(b, cols - `+${hidden}`.length, sky, `+${hidden}`, C.dim)

      for (const p of parts) px(b, p.x, p.y, mix(tone, p.c, 0.25 + 0.75 * (p.life / p.max)))
      return encode(b)
    },
  }
}

export type Stage = ReturnType<typeof createStage>
