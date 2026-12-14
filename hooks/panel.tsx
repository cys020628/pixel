// Everything with words, drawn as Text so any file name lays out correctly.
// Agents and recent activity share one column grid: mark, name, verb, target, time.
import type { Elements } from 'claude-code'

import { isEnded, MAIN, nameOf, type Act, type Agent, type FileRec, type Model } from './model'
import { agentColor, C, hex } from './theme'
import { duration, STATE, VERB, type Status } from './words'

export type Limit = { used: number; resetsAt?: string }
export type PanelInput = {
  model: Model
  cols: number
  rows: number
  now: number
  sessionStart: number
  ctxPct?: number
  limits: { five?: Limit; week?: Limit }
}
type El = Pick<Elements['terminal'], 'Box' | 'Text'>

const MARK: Record<Status, string> = {
  pending: '○', running: '●', waiting: '◐', idle: '○', completed: '✓', failed: '✗', killed: '■',
}
const VERB_W = 8
const TIME_W = 7
const DIFF_W = 9
const BOTTOM_ROWS = 4 // rule, 5h, week, status
const KEEP_ENDED = 3

const targetOf = (a: Act) => (a.verb === 'ask' ? 'your answer' : a.verb === 'todo' ? 'task list' : a.what)

/** The verb and target of what one agent is doing right now. */
export const doing = (a: Agent, now: number): { verb: string; target: string } => {
  const current = a.open[a.open.length - 1]
  if (current) return { verb: VERB[current.verb], target: targetOf(current) }
  if (a.status === 'running' && a.last?.end !== undefined && now - a.last.end < 900)
    return { verb: VERB[a.last.verb], target: targetOf(a.last) }
  return { verb: STATE[a.status], target: '' }
}

const commonDir = (dirs: string[][]) => {
  let n = 0
  while (dirs.length && dirs.every(d => d.length > n && d[n] === dirs[0]![n])) n++
  return n
}

/** The newest files that fit in `room` rows, folder lines included, grouped by folder. */
const groupFiles = (files: Map<string, FileRec>, room: number) => {
  const newest = [...files.entries()].sort((a, b) => b[1].touched - a[1].touched)
  const dirs = new Map<string, { path: string; name: string; rec: FileRec }[]>()
  let used = 0
  for (const [path, rec] of newest) {
    const parts = path.split('/').filter(Boolean)
    const name = parts.pop() ?? path
    const dir = parts.join('/')
    const cost = dirs.has(dir) ? 1 : 2
    if (used + cost > room) break
    used += cost
    if (!dirs.has(dir)) dirs.set(dir, [])
    dirs.get(dir)!.push({ path, name, rec })
  }
  const split = [...dirs.keys()].map(d => d.split('/').filter(Boolean))
  const shared = commonDir(split)
  const root = (split[0] ?? []).slice(Math.max(0, shared - 2), shared).join('/')
  const groups = [...dirs.entries()].map(([dir, list]) => ({
    label: dir.split('/').filter(Boolean).slice(shared).join('/'),
    list: list.sort((a, b) => a.name.localeCompare(b.name)),
  }))
  // files of the shared folder come first: they have no folder line of their own
  groups.sort((a, b) => Number(!!a.label) - Number(!!b.label))
  return { root, groups, hidden: newest.length - [...dirs.values()].reduce((n, l) => n + l.length, 0) }
}

export const panel = ({ Box, Text }: El, p: PanelInput) => {
  const { model, now } = p
  const width = p.cols - 2
  const tight = p.rows < 24

  const cell = (w: number, child: unknown, end = false) => (
    <Box width={Math.max(0, w)} flexShrink={0} justifyContent={end ? 'flex-end' : 'flex-start'}>
      {child as any}
    </Box>
  )
  const words = (s: string, color?: number, dim = false, bold = false) => (
    <Text wrap="truncate-end" color={color === undefined ? undefined : hex(color)} dimColor={dim} bold={bold}>{s}</Text>
  )
  const line = (...cells: unknown[]) => <Box width={width} height={1}>{cells as any}</Box>
  const blank = () => <Box height={1} />
  const head = (title: string, note = '', color?: number) => {
    const rule = Math.max(1, width - title.length - (note ? note.length + 2 : 1))
    return line(
      <Text bold>{`${title} `}</Text>,
      <Text dimColor>{'─'.repeat(rule)}</Text>,
      note
        ? <Text color={color === undefined ? undefined : hex(color)} dimColor={color === undefined}>{` ${note}`}</Text>
        : null,
    )
  }

  // ---------- agents ----------
  const tree = model.tree()
  const subs = tree.filter(x => x.agent.id !== MAIN)
  const running = subs.filter(x => x.agent.status === 'running').length
  const waiting = subs.filter(x => x.agent.status === 'waiting' || x.agent.status === 'pending').length

  const free = Math.max(1, p.rows - BOTTOM_ROWS - 1 - (tight ? 0 : 1))
  // a long conversation piles up finished ones: keep the latest few, count the rest
  const latest = new Set(
    subs.filter(x => isEnded(x.agent.status))
      .sort((a, b) => (b.agent.ended ?? 0) - (a.agent.ended ?? 0))
      .slice(0, KEEP_ENDED)
      .map(x => x.agent.id),
  )
  const alive = (a: Agent) => a.id === MAIN || !isEnded(a.status)
  let shown = tree.filter(x => alive(x.agent) || latest.has(x.agent.id))
  if (shown.length + (shown.length < tree.length ? 1 : 0) > free) shown = tree.filter(x => alive(x.agent))
  const finished = tree.length - shown.length
  let hidden = 0
  const room = free - (finished ? 1 : 0)
  if (shown.length > room) {
    const keep = Math.max(1, room - 1)
    hidden = shown.length - keep
    shown = shown.slice(0, keep)
  }
  // second lines (the task) only while files and recent keep their room
  let details = Math.max(0, free - shown.length - (finished ? 1 : 0) - (hidden ? 1 : 0) - 12)

  const names = shown.map(x => nameOf(x.agent, model.agents).length + (x.depth > 1 ? 2 : 0))
  const nameW = Math.min(p.cols < 44 ? 8 : 14, Math.max(4, ...names)) + 1
  const targetW = width - 2 - nameW - VERB_W - TIME_W

  type Row = {
    mark: string; markColor: number; name: string; nameColor: number
    verb: string; verbColor?: number; target: string; time: string; faded: boolean
  }
  const row = (r: Row) =>
    line(
      cell(2, words(r.mark, r.markColor)),
      cell(nameW, words(r.name, r.nameColor, r.faded, true)),
      cell(VERB_W, words(r.verb, r.verbColor, r.verbColor === undefined)),
      cell(targetW, words(r.target, undefined, r.faded)),
      cell(TIME_W, words(r.time, undefined, true), true),
    )

  const agentRows = shown.flatMap(({ agent: a, depth }) => {
    const main = a.id === MAIN
    const ended = isEnded(a.status)
    const current = a.open[a.open.length - 1]
    const { verb, target } = doing(a, now)
    const color = agentColor(a.num)
    const state = a.status === 'completed' ? C.done : a.status === 'failed' ? C.error
      : a.status === 'waiting' ? C.edit : ended || a.status === 'idle' || a.status === 'pending' ? C.dim : color
    const since = main ? (current ? now - current.start : undefined) : (a.ended ?? now) - a.born
    const rows = [
      row({
        mark: MARK[a.status], markColor: state,
        name: (depth > 1 ? '↳ ' : '') + nameOf(a, model.agents), nameColor: color,
        verb, verbColor: current ? color : undefined, target,
        time: since === undefined ? '' : duration(since), faded: ended,
      }),
    ]
    if (!main && !ended && a.desc && details > 0) {
      details--
      rows.push(line(cell(2 + nameW, words('')), cell(width - 2 - nameW, words(a.desc, undefined, true))))
    }
    return rows
  })
  if (finished) agentRows.push(line(cell(2, words('✓', C.done)), words(`${finished} more finished`, undefined, true)))
  if (hidden) agentRows.push(line(cell(2, words('…', C.dim)), words(`+${hidden} more`, undefined, true)))

  // ---------- files and recent ----------
  const gapRows = tight ? 0 : 1
  const rest = Math.max(0, p.rows - BOTTOM_ROWS - 1 - agentRows.length - gapRows)
  // what is still running is already on the agent rows
  const past = model.acts.filter(a => a.end !== undefined)
  let recentRoom = Math.min(4, Math.max(1, past.length))
  let fileRoom = rest - (1 + gapRows) - (1 + gapRows + recentRoom)
  if (fileRoom < 2) {
    recentRoom = 0
    fileRoom = rest - 1 - gapRows
  }

  const fileRows = []
  if (fileRoom >= 1) {
    const { root, groups, hidden: more } = groupFiles(model.files, fileRoom)
    const open = [...model.agents.values()].flatMap(a => a.open)
    if (!tight) fileRows.push(blank())
    fileRows.push(head('FILES', [root, more ? `+${more}` : ''].filter(Boolean).join('  ')))
    if (!groups.length) fileRows.push(line(words(model.files.size ? '…' : 'no files yet', undefined, true)))
    for (const g of groups) {
      if (g.label) fileRows.push(line(words(`${g.label}/`, undefined, true)))
      for (const f of g.list) {
        const worker = open.find(x => x.file === f.path)
        const agent = model.agents.get(worker ? worker.agent : f.rec.by)
        const color = f.rec.state === 'error' ? C.error : f.rec.state === 'editing' ? C.edit
          : f.rec.state === 'edited' ? C.done : C.read
        const whoW = nameW + 1
        const indent = g.label ? 2 : 0
        fileRows.push(
          line(
            cell(indent, words('')),
            cell(2, words(worker ? '▸' : '·', color, false, true)),
            cell(width - indent - 2 - DIFF_W - whoW, words(f.name, worker ? color : undefined, false, !!worker)),
            cell(DIFF_W, [
              <Text color={hex(C.done)}>{f.rec.add ? `+${f.rec.add}` : ''}</Text>,
              <Text color={hex(C.error)}>{f.rec.del ? ` -${f.rec.del}` : ''}</Text>,
            ], true),
            cell(whoW, agent ? words(nameOf(agent, model.agents), agentColor(agent.num), !worker) : words(''), true),
          ),
        )
      }
    }
  }

  const recentRows = []
  if (recentRoom > 0) {
    if (!tight) recentRows.push(blank())
    recentRows.push(head('RECENT'))
    const recent = past.slice(-recentRoom).reverse()
    if (!recent.length) recentRows.push(line(words('nothing yet', undefined, true)))
    for (const a of recent) {
      const agent = model.agents.get(a.agent)
      recentRows.push(
        row({
          mark: a.ok ? '✓' : '✗', markColor: a.ok ? C.done : C.error,
          name: agent ? nameOf(agent, model.agents) : '?', nameColor: agent ? agentColor(agent.num) : C.dim,
          verb: VERB[a.verb], target: targetOf(a),
          time: duration((a.end ?? now) - a.start), faded: true,
        }),
      )
    }
  }

  // ---------- limits and status ----------
  const barW = Math.max(6, width - 5 - 13)
  const limit = (label: string, rl: Limit | undefined, windowMs: number, note = '--') => {
    if (!rl) return line(cell(5, words(label, undefined, true)), words(note, undefined, true))
    const left = Math.max(0, Math.min(100, 100 - rl.used))
    const toReset = rl.resetsAt ? Date.parse(rl.resetsAt) - now : NaN
    let color = left > 50 ? C.done : left > 20 ? C.edit : C.error
    let time = ''
    if (toReset > 0 && toReset <= windowMs) {
      // used so far over time elapsed gives the average pace: will it run dry first?
      const elapsed = windowMs - toReset
      const eta = rl.used >= 3 && elapsed > windowMs * 0.03 ? (left / rl.used) * elapsed : Infinity
      if (eta < toReset * 0.95) {
        time = `~${duration(eta)}`
        color = C.error
      } else time = duration(toReset)
    }
    const filled = Math.round((barW * left) / 100)
    return line(
      cell(5, words(label, undefined, true)),
      cell(barW, [
        <Text color={hex(color)}>{'━'.repeat(filled)}</Text>,
        <Text dimColor>{'─'.repeat(barW - filled)}</Text>,
      ]),
      cell(5, words(`${Math.round(left)}%`, color), true),
      cell(8, words(time, undefined, true), true),
    )
  }

  const status = [
    p.ctxPct === undefined ? '' : `context ${Math.round(Math.min(100, Math.max(0, p.ctxPct)))}%`,
    duration(now - p.sessionStart),
    `${model.stats.calls} calls`,
    model.stats.fail ? `${model.stats.fail} failed` : '',
  ].filter(Boolean).join('  ·  ')

  const summary = [running ? `${running} working` : '', waiting ? `${waiting} waiting` : ''].filter(Boolean).join(', ')
  const body = [
    ...(tight ? [] : [blank()]),
    head('AGENTS', summary || (subs.length ? `${subs.length} total` : ''), running ? agentColor(1) : undefined),
    ...agentRows,
    ...fileRows,
    ...recentRows,
  ]
  // keep the limits on the bottom rows however little there is above them
  const gap = Math.max(0, p.rows - BOTTOM_ROWS - body.length)
  const noLimits = !p.limits.five && !p.limits.week

  return (
    <Box flexDirection="column" width={p.cols} paddingX={1}>
      {body}
      <Box height={gap} />
      <Text dimColor>{'─'.repeat(width)}</Text>
      {limit('5h', p.limits.five, 5 * 3600e3, noLimits ? 'limits show on subscription plans' : undefined)}
      {limit('Week', p.limits.week, 7 * 86400e3)}
      {line(words(status, undefined, true))}
    </Box>
  )
}
