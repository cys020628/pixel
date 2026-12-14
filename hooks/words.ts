/** What an agent is doing. `what` of an act is the file, command or query. */
export type Verb =
  | 'read' | 'edit' | 'write' | 'search' | 'list' | 'run' | 'delegate' | 'fetch' | 'websearch'
  | 'todo' | 'skill' | 'message' | 'ask' | 'mcp' | 'tool'

export type Status = 'pending' | 'running' | 'waiting' | 'idle' | 'completed' | 'failed' | 'killed'

export const VERB: Record<Verb, string> = {
  read: 'Read', edit: 'Edit', write: 'Write', search: 'Search', list: 'List', run: 'Run', delegate: 'Spawn',
  fetch: 'Fetch', websearch: 'Web', todo: 'Todo', skill: 'Skill', message: 'Send', ask: 'Ask', mcp: 'MCP', tool: 'Tool',
}

/** Shown in place of a verb while no tool is running. */
export const STATE: Record<Status, string> = {
  pending: 'Queued', running: 'Think', waiting: 'Wait', idle: 'Idle',
  completed: 'Done', failed: 'Failed', killed: 'Stopped',
}

export const duration = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(s / 60)
  const h = Math.floor(m / 60)
  const d = Math.floor(h / 24)
  if (d) return `${d}d${h % 24}h`
  if (h) return `${h}h${String(m % 60).padStart(2, '0')}m`
  if (m) return `${m}m${String(s % 60).padStart(2, '0')}s`
  return `${s}s`
}
