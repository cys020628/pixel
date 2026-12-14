export type Lang = 'ko' | 'en'

/** What an agent is doing, independent of language. `what` is the file, command or query. */
export type Verb =
  | 'read' | 'edit' | 'write' | 'search' | 'list' | 'run' | 'delegate' | 'fetch' | 'websearch'
  | 'todo' | 'skill' | 'message' | 'ask' | 'mcp' | 'tool'

export type Status = 'pending' | 'running' | 'waiting' | 'idle' | 'completed' | 'failed' | 'killed'

type Words = {
  activity: Record<Verb, (what: string) => string>
  /** One word for the recent list. */
  short: Record<Verb, string>
  status: Record<Status, string>
  thinking: string
  main: string
  agent: string
  agents: (total: number, running: number, waiting: number) => string
  tools: (n: number) => string
  doneCollapsed: (n: number) => string
  more: (n: number) => string
  files: string
  noFiles: string
  recent: string
  noActivity: string
  five: string
  week: string
  noLimits: string
  calls: (n: number) => string
  fails: (n: number) => string
  opened: string
  command: string
}

const after = (what: string, label: string) => (what ? `${what} ${label}` : label)
const tagged = (label: string, what: string) => (what ? `${label} · ${what}` : label)

export const WORDS: Record<Lang, Words> = {
  ko: {
    activity: {
      read: w => after(w, '읽는 중'),
      edit: w => after(w, '수정 중'),
      write: w => after(w, '작성 중'),
      search: w => tagged('검색 중', w),
      list: w => after(w, '폴더 확인 중'),
      run: w => tagged('실행', w),
      delegate: w => tagged('에이전트에게 맡김', w),
      fetch: w => tagged('웹 페이지 읽는 중', w),
      websearch: w => tagged('웹 검색 중', w),
      todo: () => '할 일 정리 중',
      skill: w => tagged('스킬 실행', w),
      message: w => tagged('메시지 보내는 중', w),
      ask: () => '답변 기다리는 중',
      mcp: w => tagged('연결 도구', w),
      tool: w => after(w, '사용 중'),
    },
    short: {
      read: '읽기', edit: '수정', write: '작성', search: '검색', list: '목록', run: '실행', delegate: '위임',
      fetch: '웹', websearch: '웹검색', todo: '할 일', skill: '스킬', message: '전달', ask: '질문', mcp: '연결', tool: '도구',
    },
    status: {
      pending: '시작 대기', running: '작업 중', waiting: '대기 중', idle: '쉬는 중',
      completed: '완료', failed: '실패', killed: '중단됨',
    },
    thinking: '생각하는 중',
    main: '메인',
    agent: '에이전트',
    agents: (t, r, w) => `에이전트 ${t} · 작업 중 ${r}${w ? ` · 대기 ${w}` : ''}`,
    tools: n => `도구 ${n}회`,
    doneCollapsed: n => `✓ 끝난 에이전트 ${n}개`,
    more: n => `+${n}개 더`,
    files: '파일',
    noFiles: '아직 건드린 파일이 없어요',
    recent: '최근',
    noActivity: '아직 활동이 없어요',
    five: '5시간',
    week: '주간',
    noLimits: '구독 계정에서만 표시돼요',
    calls: n => `호출 ${n}`,
    fails: n => `실패 ${n}`,
    opened: 'Pixel 창을 열었어요.',
    command: 'Pixel 창 열기',
  },
  en: {
    activity: {
      read: w => tagged('Reading', w),
      edit: w => tagged('Editing', w),
      write: w => tagged('Writing', w),
      search: w => tagged('Searching', w),
      list: w => tagged('Listing', w),
      run: w => tagged('Running', w),
      delegate: w => tagged('Delegating', w),
      fetch: w => tagged('Fetching', w),
      websearch: w => tagged('Web search', w),
      todo: () => 'Updating todos',
      skill: w => tagged('Skill', w),
      message: w => tagged('Messaging', w),
      ask: () => 'Waiting for your answer',
      mcp: w => tagged('MCP', w),
      tool: w => tagged('Using', w),
    },
    short: {
      read: 'READ', edit: 'EDIT', write: 'WRITE', search: 'SEARCH', list: 'LIST', run: 'RUN', delegate: 'AGENT',
      fetch: 'FETCH', websearch: 'WEB', todo: 'TODO', skill: 'SKILL', message: 'SEND', ask: 'ASK', mcp: 'MCP', tool: 'TOOL',
    },
    status: {
      pending: 'pending', running: 'working', waiting: 'waiting', idle: 'idle',
      completed: 'done', failed: 'failed', killed: 'stopped',
    },
    thinking: 'thinking',
    main: 'main',
    agent: 'agent',
    agents: (t, r, w) => `AGENTS ${t} · ${r} working${w ? ` · ${w} waiting` : ''}`,
    tools: n => `${n} calls`,
    doneCollapsed: n => `✓ ${n} finished`,
    more: n => `+${n} more`,
    files: 'FILES',
    noFiles: 'no files touched yet',
    recent: 'RECENT',
    noActivity: 'no activity yet',
    five: '5H',
    week: 'WEEK',
    noLimits: 'usage shown for subscription accounts',
    calls: n => `${n} calls`,
    fails: n => `${n} fail`,
    opened: 'Pixel opened.',
    command: 'Open the Pixel pane',
  },
}

const KOREAN = /^\s*(ko([-_.]|$)|korean|한국)/i

/** `option` wins; `auto` follows the first hint that names a language, else English. */
export const resolveLang = (option: unknown, hints: readonly unknown[]): Lang => {
  if (option === 'ko' || option === 'en') return option
  for (const hint of hints) {
    if (typeof hint !== 'string' || !hint.trim() || /^\s*(c|posix)([-_.]|$)/i.test(hint)) continue
    return KOREAN.test(hint) ? 'ko' : 'en'
  }
  return 'en'
}

export const duration = (ms: number, lang: Lang): string => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(s / 60)
  const h = Math.floor(m / 60)
  const d = Math.floor(h / 24)
  if (lang === 'ko') {
    if (d) return `${d}일 ${h % 24}시간`
    if (h) return `${h}시간 ${m % 60}분`
    if (m) return `${m}분 ${s % 60}초`
    return `${s}초`
  }
  if (d) return `${d}d${h % 24}h`
  if (h) return `${h}h${String(m % 60).padStart(2, '0')}m`
  if (m) return `${m}m${String(s % 60).padStart(2, '0')}s`
  return `${s}s`
}
