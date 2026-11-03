import type { Register } from 'claude-code'

const PANE = 'pixel'
const KEY = 'mc'

// ---------- palette ----------
const BG = 0x0e1116
const PANEL = 0x141a24
const DIM = 0x4b5563
const TEXT = 0xe6edf3
const INK = 0x1a1a1a
const SEARCH = 0x3ad1c8
const C = {
  read: 0x4aa3ff,
  editing: 0xffc83d,
  edited: 0x3ddc84,
  error: 0xff4d4d,
  idle: 0x555b66,
  agent: 0xb48cff,
}
const OUTLINE = 0x4a2316
const ORANGE = 0xd97757
const ORANGE_HI = 0xea9a7e
const ORANGE_LO = 0xb35c3f
const EYE = 0x1a1210

// ---------- model (session-lifetime; resets on reload) ----------
type FState = 'read' | 'editing' | 'edited' | 'error'
type FileRec = { state: FState; touched: number; hits: number; add: number; del: number; flash: number }
type Act = {
  id: string; tool: string; target: string; name: string; dir: string; file?: string
  start: number; end?: number; ok?: boolean; agent?: string; add: number; del: number; err?: string
}
type AgentRec = { id?: string; key: string; type: string; desc: string; last: number; born: number; done: boolean; tools: number }
type Particle = { x: number; y: number; vx: number; vy: number; g: number; life: number; max: number; c: number }
type Limit = { used: number; resetsAt?: string }

const files = new Map<string, FileRec>()
const acts: Act[] = []
const agents: AgentRec[] = []
const parts: Particle[] = []
const limits: { five?: Limit; week?: Limit } = {}
const stats = { calls: 0, fail: 0 }
let ctxPct: number | undefined // context window fill, as the status line has it
let sessionStart = Date.now()
let frame = 0
let geom = { cols: 48, rows: 30 }
let turnActive = false
let holdAct: Act | undefined
let holdUntil = 0
let errUntil = 0
let succUntil = 0
let doneUntil = 0
let jumpStart = 0
let lastActivity = Date.now()
let tone = 0x10141f
const stage = { cx: 12, gy: 12, headY: 4 } // absolute pixel coords of the character, for bursts

const EDIT = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
const READ = new Set(['Read', 'Grep', 'Glob', 'LS'])

// ---------- colors ----------
const mix = (a: number, b: number, t: number) => {
  t = Math.max(0, Math.min(1, t))
  const ch = (s: number) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t)
  return (ch(16) << 16) | (ch(8) << 8) | ch(0)
}
const dark = (c: number, k: number) => mix(BG, c, k)

// ---------- cell buffer ----------
type Buf = { w: number; h: number; ch: Uint32Array; fg: Uint32Array; bg: Uint32Array; top: Int32Array; bot: Int32Array }
const mkBuf = (w: number, h: number): Buf => ({
  w, h,
  ch: new Uint32Array(w * h), fg: new Uint32Array(w * h), bg: new Uint32Array(w * h).fill(BG),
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
// a full cell row (both halves) -- the base text sits on
const band = (b: Buf, x: number, y: number, w: number, c: number) => rect(b, x, y * 2, w, 2, c)
const text = (b: Buf, x: number, y: number, s: string, fg: number) => {
  if (y < 0 || y >= b.h) return
  for (const c of s) {
    if (x >= b.w) break
    let cp = c.codePointAt(0)!
    if (cp > 0x2fff || cp < 0x20) cp = 0x3f // keep every cell one printable width-1 BMP char
    if (x >= 0) {
      const i = y * b.w + x
      b.ch[i] = cp
      b.fg[i] = fg
    }
    x++
  }
}
const TERM_DEFAULT = 0x01000000 // "the terminal's default color" in a Raster cell
const encode = (b: Buf): string => {
  const words = new Uint32Array(b.w * b.h * 3)
  for (let i = 0; i < b.w * b.h; i++) {
    // a pixel of exactly BG means "nothing here": the terminal's own background shows
    const t = b.top[i] === BG ? -1 : b.top[i]
    const u = b.bot[i] === BG ? -1 : b.bot[i]
    let cp = 0x20, fg = TEXT, bg = TERM_DEFAULT
    if (b.ch[i]) {
      cp = b.ch[i]; fg = b.fg[i]
      if (t >= 0) bg = t
    } else if (t >= 0 && u >= 0) {
      cp = 0x2580; fg = t; bg = u // upper half block: fg = top pixel, bg = bottom pixel
    } else if (t >= 0) {
      cp = 0x2580; fg = t // top pixel only; the bottom half is the terminal's background
    } else if (u >= 0) {
      // bottom pixel only: a LOWER half block painted in fg, so the empty top half is
      // the terminal's background -- never its default foreground (that was the gray
      // bar sitting above every thin bar)
      cp = 0x2584; fg = u
    }
    words[i * 3] = cp; words[i * 3 + 1] = fg; words[i * 3 + 2] = bg
  }
  return new Uint8Array(words.buffer).toBase64()
}

// ---------- event -> model ----------
const norm = (p: string) => p.replace(/\\/g, '/')
const base = (p: string) => p.split('/').filter(Boolean).pop() ?? p
const dirOf = (p: string) => {
  const s = p.split('/')
  s.pop()
  return s.join('/') || '/'
}
const describe = (e: any): { target: string; name: string; dir: string; file?: string } => {
  const f = e.file_path ?? e.notebook_path
  if (typeof f === 'string') {
    const file = norm(f)
    return { target: file, name: base(file), dir: dirOf(file), file }
  }
  if (e.tool === 'Bash') {
    const cmd = String(e.command ?? '').replace(/\s+/g, ' ').slice(0, 80)
    return { target: cmd, name: cmd, dir: String(e.description ?? '').slice(0, 80) }
  }
  if (typeof e.path === 'string') {
    const file = norm(e.path)
    const pat = typeof e.pattern === 'string' ? e.pattern : ''
    return { target: file + (pat ? ' ' + pat : ''), name: pat || base(file), dir: file, file }
  }
  if (typeof e.pattern === 'string') return { target: e.pattern, name: e.pattern, dir: '' }
  if (e.tool === 'Agent') return { target: String(e.description ?? ''), name: String(e.description ?? ''), dir: String(e.subagent_type ?? '') }
  return { target: '', name: String(e.tool ?? ''), dir: '' }
}
const diffOf = (e: any) => {
  const n = (s: unknown) => (typeof s === 'string' && s ? s.split('\n').length : 0)
  if (e.tool === 'Write') return { add: n(e.content), del: 0 }
  if (typeof e.new_string === 'string') return { add: n(e.new_string), del: n(e.old_string) }
  return { add: 0, del: 0 }
}
const agentFor = (id?: string): AgentRec | undefined => {
  if (!id) return undefined
  let a = agents.find(x => x.id === id)
  if (!a) {
    a = agents.find(x => !x.id && !x.done) // claim the oldest spawn that has no loop yet
    if (a) a.id = id
    else agents.push((a = { id, key: id, type: 'agent', desc: id.slice(0, 8), last: 0, born: Date.now(), done: false, tools: 0 }))
  }
  return a
}
const setLimits = (rls: readonly { kind: string; percentUsed: number; resetsAt?: string }[]) => {
  limits.five = undefined
  limits.week = undefined
  for (const r of rls) {
    if (r.kind === 'five_hour') limits.five = { used: r.percentUsed, resetsAt: r.resetsAt }
    else if (r.kind === 'seven_day') limits.week = { used: r.percentUsed, resetsAt: r.resetsAt }
  }
}

// ---------- particles ----------
const burst = (x: number, y: number, c: number, n: number, spd = 0.9, g = 0.05, life = 16) => {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2
    const s = spd * (0.4 + Math.random())
    parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 0.4, g, life, max: life, c })
  }
  if (parts.length > 200) parts.splice(0, parts.length - 200)
}
const jump = () => { jumpStart = Date.now() }

// ---------- character state ----------
type CS = 'idle' | 'sleep' | 'thinking' | 'reading' | 'editing' | 'running' | 'spawn' | 'success' | 'error' | 'done'
const kindOf = (tool: string): CS =>
  EDIT.has(tool) ? 'editing' : tool === 'Bash' ? 'running' : tool === 'Agent' ? 'spawn' : 'reading'
const labelOf = (s: CS): string => {
  switch (s) {
    case 'editing': return 'Editing'
    case 'reading': return 'Reading'
    case 'running': return 'Running'
    case 'spawn': return 'Spawning'
    case 'success': return 'ok!'
    case 'error': return 'Failed'
    case 'done': return 'Done!'
    case 'thinking': return '.'.repeat(1 + ((frame >> 3) % 3))
    case 'sleep': return (frame >> 4) % 2 ? 'zZz' : 'z z'
    default: return ''
  }
}
const charState = (now: number): { s: CS; act?: Act } => {
  if (errUntil > now) return { s: 'error' }
  for (let i = acts.length - 1; i >= 0 && i > acts.length - 12; i--) {
    if (acts[i].end === undefined) return { s: kindOf(acts[i].tool), act: acts[i] }
  }
  if (holdAct && holdUntil > now) return { s: kindOf(holdAct.tool), act: holdAct }
  if (doneUntil > now) return { s: 'done' }
  if (succUntil > now) return { s: 'success' }
  if (turnActive) return { s: 'thinking' }
  if (now - lastActivity > 25000) return { s: 'sleep' }
  return { s: 'idle' }
}
const TONES: Record<CS, number> = {
  idle: 0x131826, sleep: 0x0c0f18, thinking: 0x1a1830, reading: 0x0f2540, editing: 0x35210f,
  running: 0x0f2e1d, spawn: 0x2a1840, success: 0x12301f, error: 0x3a1114, done: 0x2a2440,
}
const verbOf = (tool: string): { t: string; c: number } => {
  if (tool === 'Write') return { t: 'WRITE', c: C.editing }
  if (EDIT.has(tool)) return { t: 'EDIT', c: C.editing }
  if (tool === 'Read') return { t: 'READ', c: C.read }
  if (tool === 'Grep' || tool === 'Glob' || tool === 'LS') return { t: 'SEARCH', c: SEARCH }
  if (tool === 'Bash') return { t: 'RUN', c: C.edited }
  if (tool === 'Agent') return { t: 'AGENT', c: C.agent }
  return { t: tool.slice(0, 6).toUpperCase(), c: 0x8892a6 }
}

// ---------- drawing: stage ----------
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

const drawProps = (b: Buf, s: CS, x: number, y: number, col: number) => {
  if (s === 'reading' || s === 'editing') {
    rect(b, x, y, 6, 7, 0x8f9bb0) // muted paper with a folded corner
    px(b, x + 5, y, 0x0a0d14); px(b, x + 4, y, 0x5b6678); px(b, x + 4, y + 1, 0x5b6678); px(b, x + 5, y + 1, 0x5b6678)
    const lc = s === 'editing' ? C.editing : 0x6b7a8f
    const grow = s === 'editing' ? 1 + ((frame >> 2) % 4) : 4
    for (let l = 0; l < 3; l++) rect(b, x + 1, y + 1 + l * 2, Math.min(4, l === 2 ? grow - 1 : grow), 1, lc)
    if (s === 'reading') rect(b, x, y + ((frame >> 1) % 7), 6, 1, col)
  } else if (s === 'running') {
    rect(b, x, y, 10, 7, 0x0a0f0c)
    rect(b, x, y, 10, 1, 0x2b3340)
    px(b, x + 1, y, 0xff5f56); px(b, x + 2, y, 0xffbd2e); px(b, x + 3, y, 0x27c93f)
    px(b, x + 1, y + 2, C.edited); px(b, x + 2, y + 3, C.edited); px(b, x + 1, y + 4, C.edited)
    if ((frame >> 2) % 2 === 0) rect(b, x + 4, y + 3, 2, 2, C.edited)
    rect(b, x + 4, y + 2, Math.min(5, 2 + ((frame >> 3) % 5)), 1, dark(C.edited, 0.45))
  }
}

const drawChar = (b: Buf, cx: number, gy: number, s: CS, now: number, gaze: number) => {
  const jt = Math.min(1, (now - jumpStart) / 420)
  const jumpPx = jt < 1 ? Math.round(Math.sin(jt * Math.PI) * 3) : 0
  const shake = s === 'error' ? ((frame >> 1) % 2 ? 1 : -1) : s === 'running' ? ((frame >> 2) % 2 ? 1 : 0) : 0
  const bob = s === 'idle' || s === 'sleep' || s === 'thinking' ? (Math.sin(frame * 0.12) > 0.4 ? 1 : 0) : 0
  const ox = Math.round(cx - 6 + shake)
  const oy = Math.round(gy - 9 - jumpPx + bob)
  const P = (x: number, y: number, c: number) => px(b, ox + x, oy + y, c)

  // shadow
  const sw = Math.max(4, 10 - jumpPx * 2)
  rect(b, Math.round(cx - sw / 2), gy, sw, 1, 0x07090d)

  // body (outlined, rounded)
  SPR.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const c = SPR_C[row[x]]
      if (c !== undefined) P(x, y, c)
    }
  })

  // legs (two; the run cycle lifts them alternately)
  const lift = s === 'running' ? ((frame >> 1) % 2) : 0
  rect(b, ox + 3, oy + 7 + (lift ? 1 : 0), 2, 2 - (lift ? 1 : 0), ORANGE_LO)
  rect(b, ox + 7, oy + 7 + (lift ? 0 : 1), 2, 2 - (lift ? 0 : 1), ORANGE_LO)

  // arms: one signature move per state
  let l = 0, r = 0
  const t4 = (frame >> 2) % 2
  if (s === 'editing') { l = t4 ? -1 : 0; r = t4 ? 0 : -1 }
  else if (s === 'success') { l = -2; r = -2 }
  else if (s === 'done') { l = t4 ? -3 : -2; r = t4 ? -2 : -3 }
  else if (s === 'thinking') r = -2
  else if (s === 'error') { l = 1; r = 1 }
  rect(b, ox, oy + 3 + l, 1, 2, ORANGE)
  rect(b, ox + 11, oy + 3 + r, 1, 2, ORANGE)

  // eyes
  const blink = s === 'sleep' || (s === 'idle' && frame % 70 < 3)
  let ey = 3, ex = 0
  if (s === 'reading') ex = Math.round(Math.sin(frame * 0.18) * 1.4)
  else if (s === 'editing') ex = 1
  else if (s === 'thinking') { ey = 2; ex = 1 }
  else if (s === 'idle') ex = gaze
  const lx = Math.max(3, Math.min(4, 3 + ex))
  const rx = Math.max(7, Math.min(8, 7 + ex))
  if (s === 'error') {
    rect(b, ox + 3, oy + 3, 2, 2, C.error); rect(b, ox + 7, oy + 3, 2, 2, C.error)
  } else if (blink) {
    P(lx, 4, EYE); P(rx, 4, EYE)
  } else if (s === 'success' || s === 'done') {
    P(lx - 1, 4, EYE); P(lx, 3, EYE); P(lx + 1, 4, EYE)
    P(rx - 1, 4, EYE); P(rx, 3, EYE); P(rx + 1, 4, EYE)
  } else {
    P(lx, ey, EYE); P(lx, ey + 1, EYE); P(rx, ey, EYE); P(rx, ey + 1, EYE)
  }
}

const drawMinion = (b: Buf, x: number, gy: number, a: AgentRec, i: number, now: number, cx: number, alive: boolean) => {
  const age = (now - a.born) / 700
  let mx = x, my = gy - 4
  if (age < 1) { mx = cx + (x - cx) * age; my = gy - 4 - Math.sin(age * Math.PI) * 6 }
  else if (alive) {
    mx = x + Math.sin(frame * 0.07 + i * 2) * 2
    my = gy - 4 - ((frame >> 2) % 2 === i % 2 ? 1 : 0)
  }
  const col = a.done ? C.edited : alive ? C.agent : dark(C.agent, 0.4)
  rect(b, mx - 1, my - 1, 7, 5, mix(col, BG, 0.65)) // outline
  rect(b, mx, my, 5, 3, col)
  rect(b, mx, my, 5, 1, mix(col, 0xffffff, 0.25))
  px(b, mx + 1, my + 1, EYE); px(b, mx + 3, my + 1, EYE)
  const lf = alive ? (frame >> 1) % 2 : 0
  px(b, mx + 1, my + 3, lf ? BG : mix(col, BG, 0.4)); px(b, mx + 3, my + 3, lf ? mix(col, BG, 0.4) : BG)
  if (a.done) { px(b, mx + 1, my - 3, C.edited); px(b, mx + 2, my - 2, C.edited); px(b, mx + 3, my - 3, C.edited); px(b, mx + 4, my - 4, C.edited) }
}

const drawStage = (b: Buf, S: number, now: number, cs: { s: CS; act?: Act }) => {
  const SH = 2 * S
  const gyl = SH - 2
  const W = b.w
  const cx = Math.max(9, Math.floor(W * 0.24))
  tone = mix(tone, TONES[cs.s], 0.07)

  // sky gradient (banded to keep the palette small) + stars
  for (let p = 0; p < SH; p++) {
    const q = Math.floor(p / 3) * 3
    const c = mix(0x080b11, tone, 0.25 + 0.75 * (q / SH))
    for (let x = 0; x < W; x++) px(b, x, p, c)
  }
  for (let i = 0; i < 18; i++) {
    const sx = Math.floor(((i * 7919 + 13) % 997) / 997 * W)
    const sy = Math.floor(((i * 104729 + 7) % 991) / 991 * (SH - 8)) + 3
    const tw = (Math.sin(frame * 0.06 + i * 1.7) + 1) / 2
    px(b, sx, sy, mix(0x1c2230, 0xc9d4ea, 0.2 + 0.8 * tw * (i % 3 === 0 ? 1 : 0.6)))
  }

  // ground (scrolls while running)
  rect(b, 0, gyl, W, 1, mix(tone, 0x8892a6, 0.35))
  rect(b, 0, gyl + 1, W, SH - gyl - 1, 0x0d1017)
  const off = cs.s === 'running' ? frame : 0
  for (let x = 0; x < W; x++) if (((x + off) % 6) < 2) px(b, x, gyl + 1, mix(0x0d1017, 0x2a3140, 0.8))

  // character + props
  const gaze = Math.round(Math.sin(frame * 0.02) * 1.2)
  stage.cx = cx; stage.gy = gyl; stage.headY = gyl - 7
  drawChar(b, cx, gyl, cs.s, now, gaze)
  const propX = cx + 8
  const propY = gyl - 8 - Math.round(Math.sin(frame * 0.1) * 0.8 + 0.5)
  drawProps(b, cs.s, propX, propY, cs.s === 'reading' ? C.read : C.editing)

  // sparks while editing / smoke while running / sweat on error
  if (cs.s === 'editing' && frame % 3 === 0)
    parts.push({ x: propX + Math.random() * 6, y: propY, vx: (Math.random() - 0.5) * 0.5, vy: -0.4 - Math.random() * 0.4, g: 0.01, life: 12, max: 12, c: Math.random() < 0.5 ? C.editing : 0xffffff })
  if (cs.s === 'running' && frame % 6 === 0)
    parts.push({ x: propX + 4, y: propY - 1, vx: 0, vy: -0.25, g: 0, life: 14, max: 14, c: 0x8892a6 })
  if (cs.s === 'error' && frame % 5 === 0)
    parts.push({ x: cx + 4, y: gyl - 8, vx: 0.1, vy: 0.2, g: 0.04, life: 10, max: 10, c: 0x6cb6ff })

  // minions (subagents) on the ground, right of the character
  const shown = agents.slice(-4)
  const rightStart = propX + 14
  const spacing = Math.max(8, Math.floor((W - 6 - rightStart) / 4))
  shown.forEach((a, i) => {
    const alive = !a.done && now - a.last < 8000
    drawMinion(b, rightStart + i * spacing, gyl, a, i, now, cx, alive)
  })

  for (const p of parts) px(b, p.x, p.y, mix(0x10141f, p.c, p.life / p.max))

  // short speech bubble (details live on the activity card)
  const txt = labelOf(cs.s)
  if (txt) {
    const bw = txt.length + 2
    const bx = Math.max(1, Math.min(W - bw - 1, cx - Math.floor(bw / 2)))
    const bgc = cs.s === 'error' ? 0xffd6d6 : 0xe6edf3
    band(b, bx, 0, bw, bgc)
    text(b, bx + 1, 0, txt, INK)
    px(b, Math.max(bx + 1, Math.min(bx + bw - 2, cx)), 2, bgc)
  }
}

const stepWorld = () => {
  for (const p of parts) { p.x += p.vx; p.y += p.vy; p.vy += p.g; p.life-- }
  for (let i = parts.length - 1; i >= 0; i--) if (parts[i].life <= 0) parts.splice(i, 1)
}

// ---------- drawing: activity card ----------
const tail = (s: string, n: number) => (s.length <= n ? s : '..' + s.slice(s.length - Math.max(1, n - 2)))
const secs = (ms: number) => (ms / 1000).toFixed(1) + 's'

const drawCard = (b: Buf, y: number, now: number, cur?: Act) => {
  const W = b.w
  for (let r = 0; r < 4; r++) band(b, 1, y + r, W - 2, PANEL)
  if (!cur) {
    text(b, 3, y, 'IDLE', DIM)
    text(b, 3, y + 1, 'waiting for activity...', DIM)
    return
  }
  const running = cur.end === undefined
  const failed = cur.ok === false
  const v = verbOf(cur.tool)
  const bc = failed ? C.error : v.c
  const label = failed ? 'FAIL' : v.t
  const flash = Math.max(0, 1 - (now - cur.start) / 250)

  // verb badge
  band(b, 3, y, label.length + 2, mix(bc, 0xffffff, flash * 0.7))
  text(b, 4, y, label, INK)

  // status: spinner + elapsed, or total time
  const sx = 3 + label.length + 3
  if (running) {
    text(b, sx, y, '▖▘▝▗'[frame % 4], bc)
    text(b, sx + 2, y, secs(now - cur.start), DIM)
  } else {
    text(b, sx, y, failed ? 'failed' : 'done', failed ? C.error : C.edited)
    text(b, sx + (failed ? 7 : 5), y, secs((cur.end ?? now) - cur.start), DIM)
  }

  // diff (right aligned)
  if (cur.add || cur.del) {
    const a = `+${cur.add}`, d = `-${cur.del}`
    const x = W - 3 - (a.length + 1 + d.length)
    text(b, x, y, a, C.edited)
    text(b, x + a.length + 1, y, d, C.error)
  }

  // what: file name big, typewriter reveal on change
  const reveal = Math.floor((now - cur.start) / 22)
  text(b, 3, y + 1, cur.name.slice(0, Math.min(reveal, W - 6)), TEXT)
  // where: directory, dim, tail-truncated
  if (cur.dir) text(b, 3, y + 2, tail(cur.dir, W - 6), DIM)

  // progress bar
  const bw = W - 6
  const by = (y + 3) * 2
  rect(b, 3, by, bw, 2, dark(DIM, 0.35))
  if (running) {
    const seg = 10
    const pos = Math.floor((frame * 1.4) % (bw + seg)) - seg
    for (let i = 0; i < seg; i++) {
      const x = pos + i
      if (x >= 0 && x < bw) rect(b, 3 + x, by, 1, 2, mix(dark(bc, 0.4), bc, i / seg))
    }
  } else {
    rect(b, 3, by, bw, 2, mix(PANEL, bc, 0.45))
  }
}

// ---------- drawing: tree / panels ----------
type Node = { name: string; kids: Map<string, Node>; file?: string }

const buildTree = (paths: string[]) => {
  const segs = paths.map(p => p.split('/').filter(Boolean))
  let common = 0
  while (segs.length && segs.every(s => s.length - 1 > common && s[common] === segs[0][common])) common++
  const root: Node = { name: '', kids: new Map() }
  segs.forEach((s, i) => {
    let n = root
    s.slice(common).forEach((name, j, arr) => {
      if (!n.kids.has(name)) n.kids.set(name, { name, kids: new Map() })
      n = n.kids.get(name)!
      if (j === arr.length - 1) n.file = paths[i]
    })
  })
  const rootLabel = segs[0] ? segs[0].slice(Math.max(0, common - 2), common).join('/') : ''
  return { root, rootLabel }
}
type Row = { prefix: string; node: Node }
const flatten = (n: Node, prefix = '', out: Row[] = []) => {
  const kids = [...n.kids.values()].sort((a, b) => Number(!!a.file) - Number(!!b.file) || a.name.localeCompare(b.name))
  kids.forEach((k, i) => {
    const last = i === kids.length - 1
    out.push({ prefix: prefix + (last ? '└─ ' : '├─ '), node: k })
    flatten(k, prefix + (last ? '   ' : '│  '), out)
  })
  return out
}

// ---------- drawing: bottom block (recent / agents / limits / status) ----------
const fmtMs = (ms: number) => {
  if (!(ms > 0)) return '0m'
  const h = Math.floor(ms / 3.6e6), m = Math.floor((ms % 3.6e6) / 6e4)
  if (h >= 24) return `${Math.floor(h / 24)}d${h % 24}h`
  if (h) return `${h}h${String(m).padStart(2, '0')}m`
  return m ? `${m}m` : `${Math.max(1, Math.floor(ms / 1000))}s`
}
const RULE = dark(DIM, 0.3)
// a labelled section header: dim label, optional info, then a thin pixel rule
const section = (b: Buf, y: number, label: string, info = '', infoColor = DIM) => {
  text(b, 2, y, label, DIM)
  let x = 3 + label.length
  if (info) {
    text(b, x + 1, y, info, infoColor)
    x += info.length + 2
  }
  if (x < b.w - 3) text(b, x + 1, y, '─'.repeat(b.w - 3 - x - 1), RULE)
}

const WIN = { five: 5 * 3600e3, week: 7 * 86400e3 }
const BAR_X = 8 // the column every bottom bar starts in
const CTX_W = 8
// usage left -> color, a continuous red - yellow - green ramp
const leftColor = (left: number) => (left > 50 ? mix(C.editing, C.edited, (left - 50) / 50) : mix(C.error, C.editing, left / 50))

const drawLimit = (b: Buf, y: number, label: string, rl: Limit | undefined, now: number, winMs: number, note?: string) => {
  const W = b.w
  text(b, 2, y, label, DIM)
  const barX = BAR_X
  const barW = Math.max(6, W - barX - 3 - 15)
  // slim bar: one pixel row in the lower half of the cell, the fill only (no track)
  if (!rl) {
    text(b, barX + 1, y, note ?? '--', DIM)
    return
  }
  const left = Math.max(0, Math.min(100, 100 - rl.used))
  const toReset = rl.resetsAt ? Date.parse(rl.resetsAt) - now : NaN
  let col = leftColor(left)
  if (left <= 10 && (frame >> 3) % 2) col = dark(col, 0.45)
  rect(b, barX, y * 2 + 1, Math.round((barW * left) / 100), 1, col)

  let info = `${Math.round(left)}%`
  let infoCol = col
  if (toReset > 0 && toReset <= winMs) {
    // projected empty: used so far / time elapsed gives the average pace
    const elapsed = winMs - toReset
    if (rl.used >= 3 && elapsed > winMs * 0.03) {
      const eta = (left / rl.used) * elapsed
      if (eta < toReset * 0.95) {
        info += ` ~${fmtMs(eta)}`
        infoCol = C.error
      } else info += ` ${fmtMs(toReset)}`
    } else info += ` ${fmtMs(toReset)}`
  }
  text(b, W - 2 - info.length, y, info, infoCol)
}

// one slim row of segments split by thin vertical bars; the ctx bar starts in
// the same column as the 5H / WEEK bars above it
const SEP = dark(DIM, 0.6)
const drawStatus = (b: Buf, y: number, now: number) => {
  let x = 2
  const seg = (s: string, c: number) => { text(b, x, y, s, c); x += s.length }
  const bar = () => { text(b, x + 1, y, '│', SEP); x += 3 }
  if (ctxPct !== undefined) {
    const pct = Math.min(100, Math.max(0, ctxPct))
    const cc = pct > 85 ? C.error : pct > 65 ? C.editing : C.read
    text(b, 2, y, 'ctx', DIM)
    const bx = BAR_X
    rect(b, bx, y * 2 + 1, Math.max(1, Math.round((CTX_W * pct) / 100)), 1, cc)
    x = bx + CTX_W + 1
    seg(`${Math.round(pct)}%`, cc)
    bar()
  }
  seg(fmtMs(now - sessionStart), DIM)
  bar()
  seg(`${stats.calls} calls`, DIM)
  if (stats.fail) {
    bar()
    seg(`${stats.fail} fail`, C.error)
  }
}

const drawAgents = (b: Buf, top: number, k: number, now: number) => {
  const W = b.w
  const live = agents.filter(a => !a.done && now - a.last < 8000).length
  if (!agents.length) {
    section(b, top, 'AGENTS', 'none')
    return
  }
  section(b, top, 'AGENTS', `${live} active / ${agents.length} total`, live ? C.agent : DIM)
  // most active first, then newest
  const order = [...agents].sort((a, c) => {
    const la = !a.done && now - a.last < 8000 ? 1 : 0
    const lc = !c.done && now - c.last < 8000 ? 1 : 0
    return lc - la || c.born - a.born
  })
  order.slice(0, k).forEach((a, i) => {
    const y = top + 1 + i
    const alive = !a.done && now - a.last < 8000
    const dot = a.done ? C.edited : alive ? (frame % 8 < 4 ? C.agent : mix(C.agent, BG, 0.5)) : DIM
    rect(b, 2, y * 2, 2, 1, dot)
    const ty = a.type.replace('general-purpose', 'general').slice(0, 10)
    text(b, 5, y, ty, alive ? C.agent : DIM)
    const right = `${a.tools} calls ${fmtMs(now - a.born)}`
    text(b, 6 + ty.length, y, a.desc.slice(0, Math.max(1, W - 8 - ty.length - right.length)), alive ? TEXT : DIM)
    text(b, W - 2 - right.length, y, right, DIM)
  })
}

const drawRecent = (b: Buf, top: number, n: number) => {
  const W = b.w
  section(b, top, 'RECENT')
  const recent = acts.slice(-n)
  if (!recent.length) text(b, 5, top + 1, 'no activity yet', DIM)
  recent.forEach((a, i) => {
    const y = top + 1 + i
    const v = verbOf(a.tool)
    const running = a.end === undefined
    const failed = a.ok === false
    const dot = running ? (frame % 8 < 4 ? C.editing : dark(C.editing, 0.45)) : failed ? C.error : C.edited
    rect(b, 2, y * 2, 2, 1, dot)
    text(b, 5, y, v.t.padEnd(6), running ? v.c : mix(DIM, v.c, 0.7))
    const diff = a.add || a.del ? `+${a.add} -${a.del}` : ''
    const dur = running ? '' : `${(((a.end ?? 0) - a.start) / 1000).toFixed(1)}s`
    const right = [diff, dur].filter(Boolean).join(' ')
    const room = Math.max(1, W - 14 - right.length - 1)
    const nm = a.name.slice(0, room)
    text(b, 12, y, nm, running ? TEXT : failed ? mix(DIM, C.error, 0.5) : DIM)
    if (failed && a.err && nm.length < room - 3) text(b, 12 + nm.length + 1, y, a.err.slice(0, room - nm.length - 1), C.error)
    if (right) text(b, W - 2 - right.length, y, right, DIM)
  })
}

const draw = (b: Buf) => {
  const now = Date.now()
  const W = b.w, H = b.h
  const pulse = (hz: number) => (Math.sin(frame * 0.066 * hz * Math.PI * 2) + 1) / 2

  // layout (top to bottom): stage | card | files | recent | agents | limits
  const S = 7
  const cardY = S
  const treeLabel = S + 5
  // the bottom block is sized first; the tree gets whatever is left. When the
  // pane is short it gives up RECENT lines first, then agent rows, then RECENT.
  let nRecent = Math.max(1, Math.min(4, acts.length)) // only as many rows as there are entries
  let nAgents = Math.min(3, agents.length)
  let showRecent = true
  const bottomRows = () => 5 + (nAgents > 0 ? 1 + nAgents : 1) + (showRecent ? 1 + nRecent : 0)
  while (H - bottomRows() < treeLabel + 6) {
    if (nRecent > 1) nRecent--
    else if (nAgents > 0) nAgents--
    else if (showRecent) showRecent = false
    else break
  }
  const statusY = H - 1
  const statusRule = H - 2
  const weekY = H - 3
  const fiveY = H - 4
  const sepY = H - 5
  const agentsTop = sepY - (nAgents > 0 ? 1 + nAgents : 1)
  const recentTop = agentsTop - (showRecent ? 1 + nRecent : 0)
  const treeBottom = recentTop - 1

  // stage
  const cs = charState(now)
  drawStage(b, S, now, cs)

  // activity card
  const cur = [...acts].reverse().find(a => a.end === undefined) ?? acts[acts.length - 1]
  drawCard(b, cardY, now, cur)
  const activePath = cs.act?.file ?? (cur && cur.end === undefined ? cur.file : undefined)
  const activeVerb = cs.act ? verbOf(cs.act.tool) : cur ? verbOf(cur.tool) : undefined

  // FILE MAP
  const treeRows = Math.max(1, treeBottom - treeLabel - 1)
  section(b, treeLabel, 'FILES')
  const all = [...files.entries()].sort((a, c) => c[1].touched - a[1].touched)
  let rows: Row[] = [], label = ''
  for (let k = Math.min(all.length, treeRows); k >= 1; k--) {
    const t = buildTree(all.slice(0, k).map(x => x[0]))
    const fl = flatten(t.root)
    if (fl.length <= treeRows - 1) { rows = fl; label = t.rootLabel; break }
  }
  if (!rows.length) text(b, 2, treeLabel + 1, 'no files touched yet', DIM)
  else text(b, 2, treeLabel + 1, (label ? label + '/' : '.').slice(0, W - 4), DIM)
  rows.slice(0, treeRows - 1).forEach((r, i) => {
    const y = treeLabel + 2 + i
    if (y > treeBottom) return
    const rec = r.node.file ? files.get(r.node.file) : undefined
    const active = !!rec && r.node.file === activePath
    const age = rec ? now - rec.touched : 1e9
    const heat = rec ? Math.max(0, 1 - age / 25000) : 0
    let col = C.idle
    if (rec) {
      col = C[rec.state]
      if (rec.state === 'editing') col = mix(dark(col, 0.45), col, 0.5 + 0.5 * pulse(2.5))
      else col = mix(C.idle, col, 0.35 + 0.65 * heat)
      if (now < rec.flash) col = mix(col, 0xffffff, (rec.flash - now) / 700)
    }
    if (active) {
      band(b, 1, y, W - 2, mix(BG, activeVerb?.c ?? col, 0.16 + 0.06 * pulse(2)))
      text(b, 1, y, '▶', activeVerb?.c ?? col)
    }
    text(b, 3, y, r.prefix, DIM)
    const nx = 3 + [...r.prefix].length
    const maxName = W - nx - 13
    const nm = r.node.name + (r.node.file ? '' : '/')
    if (rec) rect(b, nx, y * 2, 2, 1, col)
    const diff = rec && (rec.add || rec.del) ? ` +${rec.add} -${rec.del}` : ''
    const shown = (nm + diff).slice(0, Math.max(1, maxName - (rec ? 3 : 0)))
    text(b, nx + (rec ? 3 : 0), y, shown, active ? TEXT : rec ? mix(DIM, TEXT, 0.3 + 0.7 * heat) : DIM)
    if (rec && active && activeVerb) {
      text(b, W - 2 - activeVerb.t.length, y, activeVerb.t, activeVerb.c)
    } else if (rec) {
      const n = Math.ceil(8 * (rec.state === 'editing' ? 1 : heat))
      // the heat fill only; no gray track behind it
      for (let k = 0; k < n; k++) rect(b, W - 10 + k, y * 2, 1, 2, col)
    }
  })

  // bottom block: RECENT | AGENTS | rule | 5H | WEEK | status
  if (showRecent) drawRecent(b, recentTop, nRecent)
  drawAgents(b, agentsTop, nAgents, now)
  text(b, 2, sepY, '─'.repeat(W - 4), RULE)
  const noLimits = !limits.five && !limits.week
  drawLimit(b, fiveY, '5H', limits.five, now, WIN.five, noLimits ? 'usage shown for subscription accounts' : undefined)
  drawLimit(b, weekY, 'WEEK', limits.week, now, WIN.week)
  text(b, 2, statusRule, '─'.repeat(W - 4), RULE)
  drawStatus(b, statusY, now)
}

const frameCells = () => {
  const b = mkBuf(geom.cols, geom.rows)
  draw(b)
  return encode(b)
}

export const register: Register = on => {
  let stop: (() => void) | undefined

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'pixel', description: 'Open the Pixel pane' })
    void $.ui.open({ id: PANE, title: 'Pixel', backgroundColor: 'transparent' })
    try {
      const u: any = await $.session.usage()
      setLimits(u.rateLimits)
      if (typeof u.context?.percent === 'number') ctxPct = u.context.percent
      const started = typeof u.startedAt === 'number' ? u.startedAt : Date.parse(u.startedAt)
      if (started > 0) sessionStart = started
    } catch {
      // no reading yet; session.measure fills it in
    }
    stop?.()
    stop = $.clock.every(66, () => {
      frame++
      stepWorld()
      void $.ui.blit({ requestId: PANE, key: KEY, cells: frameCells() }).catch(() => {})
    })
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    setLimits(e.rateLimits)
    if (typeof e.context?.percent === 'number') ctxPct = e.context.percent
    return next(e)
  })

  on('command.run', { command: 'pixel' }, async $ => {
    await $.ui.open({ id: PANE, title: 'Pixel', backgroundColor: 'transparent' })
    return { text: 'Pixel opened.' }
  })

  on('turn.start', async ($, e, next) => {
    turnActive = true
    lastActivity = Date.now()
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    turnActive = false
    lastActivity = Date.now()
    doneUntil = lastActivity + 2500
    jump()
    burst(stage.cx, stage.headY, 0xffe27a, 12, 1.1)
    burst(stage.cx, stage.headY, 0xffffff, 6, 0.7)
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const ev: any = e
    const now = Date.now()
    lastActivity = now
    const d = describe(ev)
    const df = EDIT.has(ev.tool) ? diffOf(ev) : { add: 0, del: 0 }
    const act: Act = {
      id: ev.tool_use_id ?? String(now + Math.random()), tool: ev.tool, target: d.target, name: d.name, dir: d.dir,
      file: d.file, start: now, agent: ev.agentId, add: df.add, del: df.del,
    }
    acts.push(act)
    stats.calls++
    if (acts.length > 400) acts.splice(0, acts.length - 400)
    holdAct = act
    holdUntil = now + 900
    const ag = agentFor(ev.agentId)
    if (ag) { ag.last = now; ag.tools++; ag.done = false }

    let rec: FileRec | undefined
    const file = d.file
    if (file && (EDIT.has(ev.tool) || ev.tool === 'Read')) {
      rec = files.get(file) ?? { state: 'read', touched: now, hits: 0, add: 0, del: 0, flash: 0 }
      rec.touched = now; rec.hits++
      if (EDIT.has(ev.tool)) { rec.state = 'editing'; rec.add += df.add; rec.del += df.del }
      else if (rec.state !== 'editing') rec.state = 'read'
      files.set(file, rec)
    }

    const finish = (ok: boolean, why?: unknown) => {
      const t = Date.now()
      act.end = t; act.ok = ok
      lastActivity = t
      if (!ok) {
        stats.fail++
        if (typeof why === 'string' && why) act.err = why.replace(/\s+/g, ' ').slice(0, 60)
        errUntil = t + 1100
        burst(stage.cx, stage.headY, C.error, 10, 1)
      } else if (EDIT.has(ev.tool)) {
        succUntil = t + 600
        jump()
        burst(stage.cx, stage.headY, C.edited, 8, 0.9)
      }
      if (ag) ag.last = t
      if (rec && EDIT.has(ev.tool)) { rec.state = ok ? 'edited' : 'error'; rec.flash = t + 700; rec.touched = t }
      else if (rec && !ok) rec.state = 'error'
    }
    try {
      const r: any = await next(e)
      const bad = !!(r && (r.deny || r.isError || r.is_error || r.result?.is_error))
      finish(!bad, r?.deny)
      return r
    } catch (err) {
      finish(false, err instanceof Error ? err.message : undefined)
      throw err
    }
  }).catch(($, e, next) => (next.called ? next(e) : next(e))) // an observer must never block the tool

  on('agent.spawn', async ($, e, next) => {
    const now = Date.now()
    const a: AgentRec = { key: e.tool_use_id, type: e.subagentType, desc: (e.description ?? '').slice(0, 40), last: now, born: now, done: false, tools: 0 }
    agents.push(a)
    if (agents.length > 30) agents.splice(0, agents.length - 30)
    jump()
    burst(stage.cx, stage.headY + 4, C.agent, 8, 0.9)
    try {
      return await next(e)
    } finally {
      a.done = true // a later tool call from this agent revives it
    }
  }).catch(($, e, next) => (next.called ? next(e) : next(e)))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Raster } = $.ui.resolve(e) as any
    // size the canvas to the pane body the surface actually gave us; a taller
    // canvas gets clipped (the limit bars at the bottom were the first to go)
    const props: any = e.props
    const total = e.viewport?.columns ?? 160
    const bodyCols = Number(props?.bodyColumns) || Math.floor(total * 0.38)
    const bodyRows = Number(props?.scroll?.bodyRows) || (e.viewport?.rows ?? 40) - 6
    geom = {
      cols: Math.max(30, Math.min(120, bodyCols)),
      rows: Math.max(18, Math.min(60, bodyRows)),
    }
    return (
      <Box>
        <Raster key={KEY} columns={geom.cols} rows={geom.rows} cells={frameCells()} />
      </Box>
    )
  })
}
