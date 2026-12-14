import type { Status, Verb } from './words'

export const MAIN = ''

export type FileState = 'read' | 'editing' | 'edited' | 'error'
export type FileRec = { state: FileState; touched: number; add: number; del: number; by: string }

export type Act = {
  agent: string
  tool: string
  verb: Verb
  what: string
  file?: string
  start: number
  end?: number
  ok?: boolean
  add: number
  del: number
}

export type Agent = {
  id: string
  /** 0 is the main loop; subagents count from 1 and match the number on the stage. */
  num: number
  type: string
  desc: string
  parentId?: string
  status: Status
  born: number
  ended?: number
  tools: number
  open: Act[]
  last?: Act
  errorUntil: number
  /** seen in `$.agent.list()`; one that leaves the list has ended */
  listed: boolean
}

export type Listed = { id: string; type: string; description: string; status: Status; parentId?: string }

export const isEnded = (s: Status) => s === 'completed' || s === 'failed' || s === 'killed'

const EDIT = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
const MAX_ACTS = 200
const MAX_AGENTS = 100

const norm = (p: string) => p.replace(/\\/g, '/')
export const baseName = (p: string) => p.split('/').filter(Boolean).pop() ?? p
const oneLine = (s: unknown) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, 120) : '')
const host = (url: string) => /^[a-z]+:\/\/([^/?#]+)/i.exec(url)?.[1] ?? url
const lines = (s: unknown) => (typeof s === 'string' && s ? s.split('\n').length : 0)

/** The language-neutral reading of a tool call. */
export const describe = (e: Record<string, unknown>): Pick<Act, 'verb' | 'what' | 'file' | 'add' | 'del'> => {
  const tool = String(e.tool ?? '')
  const path = e.file_path ?? e.notebook_path
  const file = typeof path === 'string' ? norm(path) : undefined
  const name = file ? baseName(file) : ''
  const none = { add: 0, del: 0 }
  if (tool === 'Read') return { verb: 'read', what: name, file, ...none }
  if (tool === 'Write') return { verb: 'write', what: name, file, add: lines(e.content), del: 0 }
  if (EDIT.has(tool)) return { verb: 'edit', what: name, file, add: lines(e.new_string), del: lines(e.old_string) }
  if (tool === 'Grep' || tool === 'Glob') return { verb: 'search', what: oneLine(e.pattern), ...none }
  if (tool === 'LS') return { verb: 'list', what: baseName(norm(oneLine(e.path))), ...none }
  if (tool === 'Bash' || tool === 'PowerShell') return { verb: 'run', what: oneLine(e.description) || oneLine(e.command), ...none }
  if (tool === 'Agent') return { verb: 'delegate', what: oneLine(e.description), ...none }
  if (tool === 'WebFetch') return { verb: 'fetch', what: host(oneLine(e.url)), ...none }
  if (tool === 'WebSearch') return { verb: 'websearch', what: oneLine(e.query), ...none }
  if (tool === 'TodoWrite' || /^Task(Create|Update|List|Get)$/.test(tool)) return { verb: 'todo', what: '', ...none }
  if (tool === 'Skill') return { verb: 'skill', what: oneLine(e.skill), ...none }
  if (tool === 'SendMessage') return { verb: 'message', what: oneLine(e.to), ...none }
  if (tool === 'AskUserQuestion') return { verb: 'ask', what: '', ...none }
  const mcp = /^mcp__(.+?)__(.+)$/.exec(tool)
  if (mcp) return { verb: 'mcp', what: `${mcp[1]} ${mcp[2]}`, ...none }
  return { verb: 'tool', what: tool, ...none }
}

export const createModel = () => {
  const agents = new Map<string, Agent>()
  const files = new Map<string, FileRec>()
  const acts: Act[] = []
  const stats = { calls: 0, fail: 0 }
  let nextNum = 1

  const blank = (id: string, num: number, now: number): Agent => ({
    id, num, type: '', desc: '', status: id === MAIN ? 'idle' : 'running',
    born: now, tools: 0, open: [], errorUntil: 0, listed: false,
  })

  const ensure = (id: string, now: number): Agent => {
    let a = agents.get(id)
    if (a) return a
    a = blank(id, id === MAIN ? 0 : nextNum++, now)
    agents.set(id, a)
    if (agents.size > MAX_AGENTS) {
      const old = [...agents.values()].find(x => x.id !== MAIN && isEnded(x.status))
      if (old) agents.delete(old.id)
    }
    return a
  }

  const setStatus = (a: Agent, status: Status, now: number) => {
    a.status = status
    if (isEnded(status)) {
      a.ended ??= now
      a.open = []
    } else a.ended = undefined
  }

  const reset = () => {
    agents.clear()
    files.clear()
    acts.length = 0
    stats.calls = 0
    stats.fail = 0
    nextNum = 1
    ensure(MAIN, Date.now())
  }
  reset()

  return {
    agents, files, acts, stats, reset,

    main: (): Agent => ensure(MAIN, Date.now()),

    spawn(info: { id: string; type: string; desc: string; parentId?: string }, now: number) {
      const a = ensure(info.id, now)
      a.type = info.type
      a.desc = oneLine(info.desc)
      a.parentId = info.parentId
    },

    turnStart(id: string, now: number) {
      setStatus(ensure(id, now), 'running', now)
    },

    turnEnd(id: string, reason: string, now: number) {
      const a = ensure(id, now)
      if (id === MAIN) {
        a.status = 'idle'
        a.open = []
      } else setStatus(a, reason === 'aborted' ? 'killed' : reason === 'answer' ? 'completed' : 'failed', now)
    },

    /** Take the engine's own roster as the truth for who is running, waiting or ended. */
    sync(list: readonly Listed[], now: number) {
      const present = new Set<string>()
      for (const info of list) {
        present.add(info.id)
        const a = ensure(info.id, now)
        a.listed = true
        a.type = info.type || a.type
        a.desc = oneLine(info.description) || a.desc
        a.parentId = info.parentId
        setStatus(a, info.status, now)
      }
      for (const a of agents.values())
        if (a.id !== MAIN && a.listed && !present.has(a.id) && !isEnded(a.status)) setStatus(a, 'completed', now)
    },

    start(agentId: string, event: Record<string, unknown>, now: number): Act {
      const a = ensure(agentId, now)
      const act: Act = { agent: agentId, tool: String(event.tool ?? ''), start: now, ...describe(event) }
      setStatus(a, 'running', now)
      a.open.push(act)
      a.tools++
      acts.push(act)
      if (acts.length > MAX_ACTS) acts.splice(0, acts.length - MAX_ACTS)
      stats.calls++
      if (act.file) {
        const rec = files.get(act.file) ?? { state: 'read' as FileState, touched: now, add: 0, del: 0, by: agentId }
        rec.touched = now
        rec.by = agentId
        if (EDIT.has(act.tool)) {
          rec.state = 'editing'
          rec.add += act.add
          rec.del += act.del
        } else if (rec.state !== 'editing') rec.state = 'read'
        files.set(act.file, rec)
      }
      return act
    },

    finish(act: Act, ok: boolean, now: number) {
      act.end = now
      act.ok = ok
      const a = agents.get(act.agent)
      if (a) {
        a.open = a.open.filter(x => x !== act)
        a.last = act
        if (!ok) a.errorUntil = now + 1100
      }
      if (!ok) stats.fail++
      const rec = act.file ? files.get(act.file) : undefined
      if (rec) {
        rec.touched = now
        if (!ok) rec.state = 'error'
        else if (EDIT.has(act.tool)) rec.state = 'edited'
      }
    },

    /** Main first, then subagents depth-first in the order they appeared. */
    tree(): { agent: Agent; depth: number }[] {
      const subs = [...agents.values()].filter(a => a.id !== MAIN).sort((a, b) => a.num - b.num)
      const known = new Set(subs.map(a => a.id))
      const out: { agent: Agent; depth: number }[] = [{ agent: ensure(MAIN, Date.now()), depth: 0 }]
      const seen = new Set<string>()
      const visit = (a: Agent, depth: number) => {
        if (seen.has(a.id)) return
        seen.add(a.id)
        out.push({ agent: a, depth })
        for (const c of subs) if (c.parentId === a.id) visit(c, depth + 1)
      }
      for (const a of subs) if (!a.parentId || !known.has(a.parentId)) visit(a, 1)
      for (const a of subs) visit(a, 1)
      return out
    },
  }
}

export type Model = ReturnType<typeof createModel>

const shortType = (type: string) => {
  const last = type.split(':').pop() || 'agent'
  return last === 'general-purpose' ? 'general' : last
}

/** How an agent is called; two of one type are told apart by number. `max` cuts it to fit. */
export const nameOf = (a: Agent, agents: ReadonlyMap<string, Agent>, max = 14): string => {
  if (a.id === MAIN) return 'main'
  const type = shortType(a.type)
  const twin = [...agents.values()].some(x => x.id !== a.id && x.id !== MAIN && shortType(x.type) === type)
  if (!twin) return type.slice(0, max)
  const n = String(a.num)
  return `${type.slice(0, max - n.length - 1)} ${n}`
}
