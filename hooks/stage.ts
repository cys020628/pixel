// The pixel stage: the only part drawn as a Raster. A Raster cell holds one width-1
// character, so nothing that can be Korean goes here; words are Text (panel.tsx).

export type Mood = 'idle' | 'sleep' | 'thinking' | 'reading' | 'editing' | 'running' | 'spawn' | 'success' | 'error' | 'done'
export type Minion = { num: number; state: 'running' | 'waiting' | 'done' | 'failed'; born: number; error: boolean }
export type Scene = { mood: Mood; minions: Minion[] }

export const C = {
  read: 0x4aa3ff,
  editing: 0xffc83d,
  edited: 0x3ddc84,
  error: 0xff4d4d,
  idle: 0x555b66,
  agent: 0xb48cff,
}

const BG = 0x0e1116
const TEXT = 0xe6edf3
const INK = 0x1a1a1a
const OUTLINE = 0x4a2316
const ORANGE = 0xd97757
const ORANGE_HI = 0xea9a7e
const ORANGE_LO = 0xb35c3f
const EYE = 0x1a1210
const TERM_DEFAULT = 0x01000000 // "the terminal's default color" in a Raster cell

/** Rows of the sky-and-ground picture; one more row under it carries the minion numbers. */
const SKY_ROWS = 7
export const STAGE_ROWS = SKY_ROWS + 1
const SLOT = 7

export const mix = (a: number, b: number, t: number) => {
  t = Math.max(0, Math.min(1, t))
  const ch = (s: number) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t)
  return (ch(16) << 16) | (ch(8) << 8) | ch(0)
}
const dark = (c: number, k: number) => mix(BG, c, k)

type Buf = { w: number; h: number; ch: Uint32Array; fg: Uint32Array; top: Int32Array; bot: Int32Array }
const mkBuf = (w: number, h: number): Buf => ({
  w, h,
  ch: new Uint32Array(w * h), fg: new Uint32Array(w * h),
  top: new Int32Array(w * h).fill(-1), bot: new Int32Array(w * h).fill(-1),
})
const px = (b: Buf, x: number, py: number, color: number) => {
  x = Math.round(x); py = Math.round(py)
  if (x < 0 || x >= b.w || py < 0 || py >= b.h * 2) return
  const i = (py >> 1) * b.w + x
  if (py & 1) b.bot[i] = color
  else b.top[i] = color
}
const rect = (b: Buf, x: number, py: number, w: number, h: number, c: number) => {
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) px(b, x + i, py + j, c)
}
/** ASCII only. */
const text = (b: Buf, x: number, y: number, s: string, fg: number) => {
  if (y < 0 || y >= b.h) return
  for (const c of s) {
    if (x >= b.w) break
    if (x >= 0) {
      const i = y * b.w + x
      b.ch[i] = c.charCodeAt(0)
      b.fg[i] = fg
    }
    x++
  }
}
const encode = (b: Buf): string => {
  const words = new Uint32Array(b.w * b.h * 3)
  for (let i = 0; i < b.w * b.h; i++) {
    // a pixel of exactly BG means "nothing here": the terminal's own background shows
    const t = b.top[i] === BG ? -1 : (b.top[i] ?? -1)
    const u = b.bot[i] === BG ? -1 : (b.bot[i] ?? -1)
    let cp = 0x20, fg = TEXT, bg = TERM_DEFAULT
    if (b.ch[i]) {
      cp = b.ch[i] ?? 0x20; fg = b.fg[i] ?? TEXT
      if (t >= 0) bg = t
    } else if (t >= 0 && u >= 0) {
      cp = 0x2580; fg = t; bg = u // upper half block: fg = top pixel, bg = bottom pixel
    } else if (t >= 0) {
      cp = 0x2580; fg = t
    } else if (u >= 0) {
      cp = 0x2584; fg = u // lower half block, so the empty top half stays unpainted
    }
    words[i * 3] = cp; words[i * 3 + 1] = fg; words[i * 3 + 2] = bg
  }
  return (new Uint8Array(words.buffer) as Uint8Array & { toBase64(): string }).toBase64()
}

const SPR = [
  '...######...',
  '..#hhhhhh#..',
  '.#oooooooo#.',
  '.#oooooooo#.',
  '.#oooooooo#.',
  '.#ssssssss#.',
  '..########..',
]
const SPR_C: Record<string, number> = { '#': OUTLINE, h: ORANGE_HI, o: ORANGE, s: ORANGE_LO }

const TONES: Record<Mood, number> = {
  idle: 0x131826, sleep: 0x0c0f18, thinking: 0x1a1830, reading: 0x0f2540, editing: 0x35210f,
  running: 0x0f2e1d, spawn: 0x2a1840, success: 0x12301f, error: 0x3a1114, done: 0x2a2440,
}

type Particle = { x: number; y: number; vx: number; vy: number; g: number; life: number; max: number; c: number }

export const createStage = () => {
  const parts: Particle[] = []
  const anchor = { cx: 12, gy: 12, headY: 4 } // where bursts appear
  let frame = 0
  let jumpStart = 0
  let tone = 0x10141f

  const drawProps = (b: Buf, mood: Mood, x: number, y: number) => {
    if (mood === 'reading' || mood === 'editing') {
      rect(b, x, y, 6, 7, 0x8f9bb0) // muted paper with a folded corner
      px(b, x + 5, y, 0x0a0d14); px(b, x + 4, y, 0x5b6678); px(b, x + 4, y + 1, 0x5b6678); px(b, x + 5, y + 1, 0x5b6678)
      const lc = mood === 'editing' ? C.editing : 0x6b7a8f
      const grow = mood === 'editing' ? 1 + ((frame >> 2) % 4) : 4
      for (let l = 0; l < 3; l++) rect(b, x + 1, y + 1 + l * 2, Math.min(4, l === 2 ? grow - 1 : grow), 1, lc)
      if (mood === 'reading') rect(b, x, y + ((frame >> 1) % 7), 6, 1, C.read)
    } else if (mood === 'running') {
      rect(b, x, y, 10, 7, 0x0a0f0c)
      rect(b, x, y, 10, 1, 0x2b3340)
      px(b, x + 1, y, 0xff5f56); px(b, x + 2, y, 0xffbd2e); px(b, x + 3, y, 0x27c93f)
      px(b, x + 1, y + 2, C.edited); px(b, x + 2, y + 3, C.edited); px(b, x + 1, y + 4, C.edited)
      if ((frame >> 2) % 2 === 0) rect(b, x + 4, y + 3, 2, 2, C.edited)
      rect(b, x + 4, y + 2, Math.min(5, 2 + ((frame >> 3) % 5)), 1, dark(C.edited, 0.45))
    }
  }

  const drawChar = (b: Buf, cx: number, gy: number, mood: Mood, now: number, gaze: number) => {
    const jt = Math.min(1, (now - jumpStart) / 420)
    const jumpPx = jt < 1 ? Math.round(Math.sin(jt * Math.PI) * 3) : 0
    const shake = mood === 'error' ? ((frame >> 1) % 2 ? 1 : -1) : mood === 'running' ? ((frame >> 2) % 2 ? 1 : 0) : 0
    const bob = mood === 'idle' || mood === 'sleep' || mood === 'thinking' ? (Math.sin(frame * 0.12) > 0.4 ? 1 : 0) : 0
    const ox = Math.round(cx - 6 + shake)
    const oy = Math.round(gy - 9 - jumpPx + bob)
    const P = (x: number, y: number, c: number) => px(b, ox + x, oy + y, c)

    const sw = Math.max(4, 10 - jumpPx * 2)
    rect(b, Math.round(cx - sw / 2), gy, sw, 1, 0x07090d) // shadow

    SPR.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) {
        const c = SPR_C[row[x] ?? '']
        if (c !== undefined) P(x, y, c)
      }
    })

    // legs: the run cycle lifts them alternately
    const lift = mood === 'running' ? (frame >> 1) % 2 : 0
    rect(b, ox + 3, oy + 7 + (lift ? 1 : 0), 2, 2 - (lift ? 1 : 0), ORANGE_LO)
    rect(b, ox + 7, oy + 7 + (lift ? 0 : 1), 2, 2 - (lift ? 0 : 1), ORANGE_LO)

    // arms: one signature move per mood
    let l = 0, r = 0
    const t4 = (frame >> 2) % 2
    if (mood === 'editing') { l = t4 ? -1 : 0; r = t4 ? 0 : -1 }
    else if (mood === 'success') { l = -2; r = -2 }
    else if (mood === 'done') { l = t4 ? -3 : -2; r = t4 ? -2 : -3 }
    else if (mood === 'thinking') r = -2
    else if (mood === 'error') { l = 1; r = 1 }
    rect(b, ox, oy + 3 + l, 1, 2, ORANGE)
    rect(b, ox + 11, oy + 3 + r, 1, 2, ORANGE)

    // eyes
    const blink = mood === 'sleep' || (mood === 'idle' && frame % 70 < 3)
    let ey = 3, ex = 0
    if (mood === 'reading') ex = Math.round(Math.sin(frame * 0.18) * 1.4)
    else if (mood === 'editing') ex = 1
    else if (mood === 'thinking') { ey = 2; ex = 1 }
    else if (mood === 'idle') ex = gaze
    const lx = Math.max(3, Math.min(4, 3 + ex))
    const rx = Math.max(7, Math.min(8, 7 + ex))
    if (mood === 'error') {
      rect(b, ox + 3, oy + 3, 2, 2, C.error); rect(b, ox + 7, oy + 3, 2, 2, C.error)
    } else if (blink) {
      P(lx, 4, EYE); P(rx, 4, EYE)
    } else if (mood === 'success' || mood === 'done') {
      P(lx - 1, 4, EYE); P(lx, 3, EYE); P(lx + 1, 4, EYE)
      P(rx - 1, 4, EYE); P(rx, 3, EYE); P(rx + 1, 4, EYE)
    } else {
      P(lx, ey, EYE); P(lx, ey + 1, EYE); P(rx, ey, EYE); P(rx, ey + 1, EYE)
    }
  }

  const drawMinion = (b: Buf, x: number, gy: number, m: Minion, i: number, now: number, cx: number) => {
    const age = (now - m.born) / 700
    const alive = m.state === 'running'
    let mx = x, my = gy - 4
    if (age < 1) { mx = cx + (x - cx) * age; my = gy - 4 - Math.sin(age * Math.PI) * 6 }
    else if (alive) {
      mx = x + Math.round(Math.sin(frame * 0.07 + i * 2))
      my = gy - 4 - ((frame >> 2) % 2 === i % 2 ? 1 : 0)
    }
    const col = m.error || m.state === 'failed' ? C.error
      : m.state === 'done' ? C.edited
      : m.state === 'waiting' ? C.editing
      : C.agent
    rect(b, mx - 1, my - 1, 7, 5, mix(col, BG, 0.65)) // outline
    rect(b, mx, my, 5, 3, col)
    rect(b, mx, my, 5, 1, mix(col, 0xffffff, 0.25))
    px(b, mx + 1, my + 1, EYE); px(b, mx + 3, my + 1, EYE)
    const lf = alive ? (frame >> 1) % 2 : 0
    px(b, mx + 1, my + 3, lf ? BG : mix(col, BG, 0.4)); px(b, mx + 3, my + 3, lf ? mix(col, BG, 0.4) : BG)
    if (m.state === 'done') { px(b, mx + 1, my - 3, C.edited); px(b, mx + 2, my - 2, C.edited); px(b, mx + 3, my - 3, C.edited); px(b, mx + 4, my - 4, C.edited) }
    const n = String(m.num)
    text(b, Math.round(x + 2 - (n.length - 1) / 2), SKY_ROWS, n, col)
  }

  return {
    jump() { jumpStart = Date.now() },

    burst(c: number, n: number, spd = 0.9, dy = 0) {
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2
        const s = spd * (0.4 + Math.random())
        parts.push({ x: anchor.cx, y: anchor.headY + dy, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 0.4, g: 0.05, life: 16, max: 16, c })
      }
      if (parts.length > 200) parts.splice(0, parts.length - 200)
    },

    step() {
      frame++
      for (const p of parts) { p.x += p.vx; p.y += p.vy; p.vy += p.g; p.life-- }
      for (let i = parts.length - 1; i >= 0; i--) if ((parts[i]?.life ?? 0) <= 0) parts.splice(i, 1)
    },

    /** The encoded cells of a `cols` x STAGE_ROWS Raster. */
    cells(cols: number, scene: Scene, now: number): string {
      const b = mkBuf(cols, STAGE_ROWS)
      const { mood } = scene
      const SH = 2 * SKY_ROWS
      const gy = SH - 2
      const W = b.w
      const cx = Math.max(9, Math.floor(W * 0.18))
      tone = mix(tone, TONES[mood], 0.07)

      // sky gradient (banded to keep the palette small) and stars
      for (let p = 0; p < SH; p++) {
        const q = Math.floor(p / 3) * 3
        const c = mix(0x080b11, tone, 0.25 + 0.75 * (q / SH))
        for (let x = 0; x < W; x++) px(b, x, p, c)
      }
      for (let i = 0; i < 18; i++) {
        const sx = Math.floor((((i * 7919 + 13) % 997) / 997) * W)
        const sy = Math.floor((((i * 104729 + 7) % 991) / 991) * (SH - 8)) + 3
        const tw = (Math.sin(frame * 0.06 + i * 1.7) + 1) / 2
        px(b, sx, sy, mix(0x1c2230, 0xc9d4ea, 0.2 + 0.8 * tw * (i % 3 === 0 ? 1 : 0.6)))
      }

      // ground, scrolling while running
      rect(b, 0, gy, W, 1, mix(tone, 0x8892a6, 0.35))
      rect(b, 0, gy + 1, W, SH - gy - 1, 0x0d1017)
      const off = mood === 'running' ? frame : 0
      for (let x = 0; x < W; x++) if ((x + off) % 6 < 2) px(b, x, gy + 1, mix(0x0d1017, 0x2a3140, 0.8))

      anchor.cx = cx; anchor.gy = gy; anchor.headY = gy - 7
      drawChar(b, cx, gy, mood, now, Math.round(Math.sin(frame * 0.02) * 1.2))
      const propX = cx + 8
      const propY = gy - 8 - Math.round(Math.sin(frame * 0.1) * 0.8 + 0.5)
      drawProps(b, mood, propX, propY)
      const hasProp = mood === 'reading' || mood === 'editing' || mood === 'running'

      // sparks while editing, smoke while running, sweat on error
      if (mood === 'editing' && frame % 3 === 0)
        parts.push({ x: propX + Math.random() * 6, y: propY, vx: (Math.random() - 0.5) * 0.5, vy: -0.4 - Math.random() * 0.4, g: 0.01, life: 12, max: 12, c: Math.random() < 0.5 ? C.editing : 0xffffff })
      if (mood === 'running' && frame % 6 === 0)
        parts.push({ x: propX + 4, y: propY - 1, vx: 0, vy: -0.25, g: 0, life: 14, max: 14, c: 0x8892a6 })
      if (mood === 'error' && frame % 5 === 0)
        parts.push({ x: cx + 4, y: gy - 8, vx: 0.1, vy: 0.2, g: 0.04, life: 10, max: 10, c: 0x6cb6ff })

      // subagents stand to the right of the character, as many as fit
      const start = cx + (hasProp ? 21 : 11)
      let slots = Math.max(0, Math.floor((W - start + 1) / SLOT))
      if (scene.minions.length > slots) slots = Math.max(0, Math.floor((W - start - 3) / SLOT)) // room for "+N"
      scene.minions.slice(0, slots).forEach((m, i) => drawMinion(b, start + i * SLOT, gy, m, i, now, cx))
      const hidden = scene.minions.length - slots
      if (hidden > 0) text(b, W - `+${hidden}`.length, SKY_ROWS - 2, `+${hidden}`, C.agent)

      for (const p of parts) px(b, p.x, p.y, mix(0x10141f, p.c, p.life / p.max))

      // a short symbol bubble; words live in the panel below
      const bubble = mood === 'thinking' ? '.'.repeat(1 + ((frame >> 3) % 3))
        : mood === 'sleep' ? ((frame >> 4) % 2 ? 'zZz' : 'z z')
        : mood === 'error' ? '!' : ''
      if (bubble) {
        const bw = bubble.length + 2
        const bx = Math.max(1, Math.min(W - bw - 1, cx - Math.floor(bw / 2)))
        const bgc = mood === 'error' ? 0xffd6d6 : TEXT
        rect(b, bx, 0, bw, 2, bgc)
        text(b, bx + 1, 0, bubble, INK)
        px(b, Math.max(bx + 1, Math.min(bx + bw - 2, cx)), 2, bgc)
      }
      return encode(b)
    },
  }
}

export type Stage = ReturnType<typeof createStage>
