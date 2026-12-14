// Everything with words. Drawn as Text so Korean (double-width) lays out correctly.
import type { Elements } from 'claude-code'

import { duration, WORDS, type Lang, type Status, type Verb } from './i18n'
import { isEnded, MAIN, type Act, type Agent, type FileRec, type Model } from './model'

export type Limit = { used: number; resetsAt?: string }
export type PanelInput = {
  model: Model
  lang: Lang
  cols: number
  rows: number
  now: number
  sessionStart: number
  ctxPct?: number
  limits: { five?: Limit; week?: Limit }
}
type El = Pick<Elements['terminal'], 'Box' | 'Text'>

const RED = '#ff4d4d'
const GREEN = '#3ddc84'
const YELLOW = '#ffc83d'
const BLUE = '#4aa3ff'
const TEAL = '#3ad1c8'
const PURPLE = '#b48cff'
const GRAY = '#8892a6'
const ORANGE = '#d97757'

const VERB_COLOR: Record<Verb, string> = {
  read: BLUE, edit: YELLOW, write: YELLOW, search: TEAL, list: TEAL, run: GREEN, delegate: PURPLE,
  fetch: BLUE, websearch: TEAL, todo: GRAY, skill: PURPLE, message: PURPLE, ask: YELLOW, mcp: GRAY, tool: GRAY,
}
const MARK: Record<Status, { mark: string; color: string }> = {
  pending: { mark: '○', color: GRAY },
  running: { mark: '●', color: PURPLE },
  waiting: { mark: '◐', color: YELLOW },
  idle: { mark: '○', color: GRAY },
  completed: { mark: '✓', color: GREEN },
  failed: { mark: '✗', color: RED },
  killed: { mark: '■', color: GRAY },
}
const BOTTOM_ROWS = 4 // rule, 5H, WEEK, status
const KEEP_ENDED = 3

export const activityOf = (a: Act, lang: Lang) => WORDS[lang].activity[a.verb](a.what)

/** What one agent is doing right now, in words. */
export const doing = (a: Agent, lang: Lang, now: number): string => {
  const w = WORDS[lang]
  const current = a.open[a.open.length - 1]
  if (current) return activityOf(current, lang)
  if (a.status !== 'running') return w.status[a.status]
  if (a.last?.end !== undefined && now - a.last.end < 900) return activityOf(a.last, lang)
  return w.thinking
}

const nameOf = (a: Agent, lang: Lang) => {
  if (a.id === MAIN) return WORDS[lang].main
  const type = a.type === 'general-purpose' ? 'general' : a.type || WORDS[lang].agent
  return `${a.num} ${type}`
}
const tagOf = (model: Model, id: string) => (id === MAIN ? 'M' : String(model.agents.get(id)?.num ?? '?'))

type Node = { name: string; kids: Map<string, Node>; file?: string }
type TreeRow = { prefix: string; node: Node }

const buildTree = (paths: string[]) => {
  const segs = paths.map(p => p.split('/').filter(Boolean))
  let common = 0
  while (segs.length && segs.every(s => s.length - 1 > common && s[common] === segs[0]![common])) common++
  const root: Node = { name: '', kids: new Map() }
  segs.forEach((s, i) => {
    let n = root
    s.slice(common).forEach((name, j, arr) => {
      let kid = n.kids.get(name)
      if (!kid) n.kids.set(name, (kid = { name, kids: new Map() }))
      n = kid
      if (j === arr.length - 1) n.file = paths[i]
    })
  })
  return { root, rootLabel: segs[0] ? segs[0].slice(Math.max(0, common - 2), common).join('/') : '' }
}
const flatten = (n: Node, prefix = '', out: TreeRow[] = []): TreeRow[] => {
  const kids = [...n.kids.values()].sort((a, b) => Number(!!a.file) - Number(!!b.file) || a.name.localeCompare(b.name))
  kids.forEach((k, i) => {
    const last = i === kids.length - 1
    out.push({ prefix: prefix + (last ? '└─ ' : '├─ '), node: k })
    flatten(k, prefix + (last ? '   ' : '│  '), out)
  })
  return out
}

/** The newest files that fit in `room` rows as a tree, its root label included. */
const fileTree = (files: Map<string, FileRec>, room: number) => {
  const newest = [...files.entries()].sort((a, b) => b[1].touched - a[1].touched).map(x => x[0])
  for (let k = Math.min(newest.length, room - 1); k >= 1; k--) {
    const t = buildTree(newest.slice(0, k))
    const rows = flatten(t.root)
    if (rows.length <= room - 1) return { rows, label: t.rootLabel ? `${t.rootLabel}/` : './' }
  }
  return undefined
}

export const panel = ({ Box, Text }: El, p: PanelInput) => {
  const { model, lang, cols, now } = p
  const w = WORDS[lang]

  const line = (left: unknown, right?: string, rightColor?: string) => (
    <Box width={cols} height={1} justifyContent="space-between">
      <Box flexShrink={1}>
        <Text wrap="truncate-end">{left as any}</Text>
      </Box>
      {right ? (
        <Box flexShrink={0} marginLeft={1}>
          <Text color={rightColor} dimColor={!rightColor}>{right}</Text>
        </Box>
      ) : null}
    </Box>
  )
  const header = (label: string, color?: string) =>
    line(<Text bold color={color} dimColor={!color}>{label}</Text>)

  // ---------- agents ----------
  const tree = model.tree()
  const subs = tree.filter(x => x.agent.id !== MAIN)
  const running = subs.filter(x => x.agent.status === 'running').length
  const waiting = subs.filter(x => x.agent.status === 'waiting' || x.agent.status === 'pending').length

  const free = Math.max(1, p.rows - BOTTOM_ROWS - 1)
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
  const agentLines = shown.length + (finished ? 1 : 0) + (hidden ? 1 : 0)
  // second lines (task and call count) only while files and recent keep their room
  let details = Math.max(0, free - agentLines - 8)

  const agentRows = shown.flatMap(({ agent: a, depth }) => {
    const main = a.id === MAIN
    const m = MARK[a.status]
    const current = a.open[a.open.length - 1]
    const ended = isEnded(a.status)
    const indent = depth ? `${'  '.repeat(depth - 1)}└ ` : ''
    const since = main ? (current ? now - current.start : undefined) : (a.ended ?? now) - a.born
    const rows = [
      line(
        [
          <Text dimColor>{indent}</Text>,
          <Text color={m.color}>{m.mark} </Text>,
          <Text bold color={main ? ORANGE : ended ? GRAY : PURPLE}>{nameOf(a, lang)} </Text>,
          <Text color={current ? VERB_COLOR[current.verb] : undefined} dimColor={ended}>
            {doing(a, lang, now)}
          </Text>,
        ],
        since === undefined ? undefined : duration(since, lang),
      ),
    ]
    if (!main && !ended && a.desc && details > 0) {
      details--
      rows.push(line(<Text dimColor>{`${'  '.repeat(depth)}  “${a.desc}” · ${w.tools(a.tools)}`}</Text>))
    }
    return rows
  })
  if (finished) agentRows.push(line(<Text color={GREEN} dimColor>{w.doneCollapsed(finished)}</Text>))
  if (hidden) agentRows.push(line(<Text dimColor>{w.more(hidden)}</Text>))

  // ---------- files and recent ----------
  const rest = Math.max(0, p.rows - BOTTOM_ROWS - 1 - agentRows.length)
  let recentRoom = Math.min(4, Math.max(1, model.acts.length))
  let fileRoom = rest - 1 - (1 + recentRoom)
  if (fileRoom < 2) {
    recentRoom = 0
    fileRoom = rest - 1
  }

  const fileRows = []
  if (fileRoom >= 1) {
    fileRows.push(header(w.files))
    const open = [...model.agents.values()].flatMap(a => a.open)
    const t = fileTree(model.files, fileRoom)
    if (!t) fileRows.push(line(<Text dimColor>{model.files.size ? '…' : w.noFiles}</Text>))
    else {
      fileRows.push(line(<Text dimColor>{t.label}</Text>))
      for (const r of t.rows) {
        const rec = r.node.file ? model.files.get(r.node.file) : undefined
        const workers = open.filter(x => x.file === r.node.file && r.node.file)
        const color = !rec ? undefined : rec.state === 'error' ? RED : rec.state === 'editing' ? YELLOW
          : rec.state === 'edited' ? GREEN : BLUE
        const diff = rec && (rec.add || rec.del) ? `+${rec.add} -${rec.del}` : ''
        const busy = workers.length ? `▶${workers.map(x => tagOf(model, x.agent)).join(',')}` : ''
        fileRows.push(
          line(
            [
              <Text dimColor>{r.prefix}</Text>,
              <Text color={color} bold={!!busy} dimColor={!rec}>{r.node.name + (r.node.file ? '' : '/')}</Text>,
              <Text dimColor>{diff ? ` ${diff}` : ''}</Text>,
            ],
            busy || undefined,
            busy ? color : undefined,
          ),
        )
      }
    }
  }

  const recentRows = []
  if (recentRoom > 0) {
    recentRows.push(header(w.recent))
    const recent = model.acts.slice(-recentRoom)
    if (!recent.length) recentRows.push(line(<Text dimColor>{w.noActivity}</Text>))
    for (const a of recent) {
      const state = a.end === undefined ? { mark: '●', color: YELLOW } : a.ok ? { mark: '✓', color: GREEN } : { mark: '✗', color: RED }
      const right = [a.add || a.del ? `+${a.add} -${a.del}` : '', a.end === undefined ? '' : duration(a.end - a.start, lang)]
        .filter(Boolean).join(' ')
      recentRows.push(
        line(
          [
            <Text color={state.color}>{state.mark} </Text>,
            <Text dimColor>{tagOf(model, a.agent)} </Text>,
            <Text color={VERB_COLOR[a.verb]}>{w.short[a.verb]} </Text>,
            <Text dimColor={a.end !== undefined}>{a.what}</Text>,
          ],
          right || undefined,
        ),
      )
    }
  }

  // ---------- limits and status ----------
  const barWidth = Math.max(6, cols - 28)
  const limit = (label: string, rl: Limit | undefined, windowMs: number, note?: string) => {
    if (!rl) return line(<Text dimColor>{`${label}  ${note ?? '--'}`}</Text>)
    const left = Math.max(0, Math.min(100, 100 - rl.used))
    const toReset = rl.resetsAt ? Date.parse(rl.resetsAt) - now : NaN
    let color = left > 50 ? GREEN : left > 20 ? YELLOW : RED
    let info = `${Math.round(left)}%`
    if (toReset > 0 && toReset <= windowMs) {
      // used so far over time elapsed gives the average pace: will it run dry first?
      const elapsed = windowMs - toReset
      const eta = rl.used >= 3 && elapsed > windowMs * 0.03 ? (left / rl.used) * elapsed : Infinity
      if (eta < toReset * 0.95) {
        info += ` ~${duration(eta, lang)}`
        color = RED
      } else info += ` ${duration(toReset, lang)}`
    }
    const filled = Math.round((barWidth * left) / 100)
    return line(
      [
        <Text dimColor>{label + ' '.repeat(label === w.week && lang === 'ko' ? 3 : lang === 'ko' ? 2 : 6 - label.length)}</Text>,
        <Text color={color}>{'▄'.repeat(filled)}</Text>,
      ],
      info,
      color,
    )
  }

  const status = [
    p.ctxPct === undefined ? '' : `ctx ${Math.round(Math.min(100, Math.max(0, p.ctxPct)))}%`,
    duration(now - p.sessionStart, lang),
    w.calls(model.stats.calls),
    model.stats.fail ? w.fails(model.stats.fail) : '',
  ].filter(Boolean).join('  │  ')

  const body = [
    header(w.agents(subs.length, running, waiting), running ? PURPLE : undefined),
    ...agentRows,
    ...fileRows,
    ...recentRows,
  ]
  // keep the limits on the bottom rows however little there is above them
  const gap = Math.max(0, p.rows - BOTTOM_ROWS - body.length)
  const noLimits = !p.limits.five && !p.limits.week

  return (
    <Box flexDirection="column" width={cols}>
      {body}
      <Box height={gap} />
      <Text dimColor>{'─'.repeat(cols)}</Text>
      {limit(w.five, p.limits.five, 5 * 3600e3, noLimits ? w.noLimits : undefined)}
      {limit(w.week, p.limits.week, 7 * 86400e3)}
      {line(<Text dimColor>{status}</Text>)}
    </Box>
  )
}
