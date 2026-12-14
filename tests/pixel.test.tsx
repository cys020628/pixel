import { expect, mock, test } from 'claude-code/testing'

const PANE = {
  plugin: 'pixel',
  component: 'Pane',
  requestId: 'pixel',
  props: {
    title: 'Pixel',
    isFocused: false,
    bodyColumns: 56,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

/** Stands in for the engine: answers what the mod asks of it, and holds every tool call open. */
const world = (on: any, roster: any[] = [], env: Record<string, string> = { LANG: 'ko_KR.UTF-8' }) => {
  const held: (() => void)[] = []
  const clock = mock.clock(on, { now: 1000 })
  mock.env(on, env)
  on('settings.read', () => ({ value: {} }))
  on('command.register', () => ({ value: { command: 'pixel' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.blit', () => ({ value: {} }))
  on('ui.invalidate', () => ({ value: undefined }))
  on('session.usage', () => ({ value: { rateLimits: [], context: { percent: 12 }, startedAt: 0 } }))
  on('agent.list', () => ({ value: roster }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('turn.start', (_: any, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('agent.spawn', (_: any, e: any) => ({ model: 'm', agentId: `id-${e.tool_use_id}` }))
  on('tool.call', async (_: any, e: any) => {
    if (e.hold) await new Promise<void>(done => held.push(done))
    return { result: {} }
  })
  return { clock, roster, release: () => held.splice(0).forEach(done => done()) }
}

const start = ($: any) => $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
const spawn = ($: any, n: number, subagentType: string, description: string) =>
  $.agent.spawn({
    tool_use_id: `t${n}`, prompt: 'p', description, subagentType, background: true, fork: false,
    parentModel: 'm', provider: { plugin: 'engine', tier: 'core' },
  })
const finishTurn = ($: any, agentId?: string) =>
  $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 'x', reason: 'answer', agentId })

const words = async (ui: any): Promise<string> =>
  (await ui.findAll({ type: 'Text' })).map((t: any) => t.text).join('\n')

test('each parallel agent shows its own work, in Korean', async ($, on) => {
  const w = world(on)
  await start($)
  await $.turn.start({ text: 'go', turnId: 'm1' })
  await spawn($, 1, 'Explore', '인증 코드 찾기')
  await spawn($, 2, 'general-purpose', '테스트 작성')
  const calls = [
    $.tool.call({ tool: 'Read', file_path: '/proj/src/로그인.ts', agentId: 'id-t1', hold: true } as any),
    $.tool.call({ tool: 'Bash', command: 'npm test', description: '테스트 실행', agentId: 'id-t2', hold: true } as any),
    $.tool.call({ tool: 'Edit', file_path: '/proj/src/app.ts', old_string: 'a', new_string: 'b', hold: true } as any),
  ]
  await w.clock.settle()

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const text = await words(ui)
  expect(text).toContain('에이전트 2 · 작업 중 2')
  expect(text).toContain('로그인.ts 읽는 중')
  expect(text).toContain('실행 · 테스트 실행')
  expect(text).toContain('app.ts 수정 중')
  expect(text).toContain('“인증 코드 찾기”')
  expect(text).toContain('2 general')
  await ui.unmount()

  w.release()
  await Promise.all(calls)
})

test('a subagent finishing does not end the main turn', async ($, on) => {
  world(on)
  await start($)
  await $.turn.start({ text: 'go', turnId: 'm1' })
  await spawn($, 1, 'Explore', '조사')
  await $.turn.start({ text: 'p', turnId: 's1', agentId: 'id-t1' } as any)
  await finishTurn($, 'id-t1')

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const text = await words(ui)
  expect(text).toContain('에이전트 1 · 작업 중 0')
  expect(text).toMatch(/1 Explore 완료/)
  expect(text).toMatch(/메인 생각하는 중/)
  await ui.unmount()
})

test("the engine's roster says who is waiting, failed or done", async ($, on) => {
  const roster = [
    { id: 'a', type: 'Plan', description: '설계', status: 'waiting', kind: 'local_agent' },
    { id: 'b', type: 'Explore', description: '탐색', status: 'failed', kind: 'local_agent' },
    { id: 'c', type: 'claude', description: '하위 작업', status: 'running', kind: 'local_agent', parentId: 'a' },
  ]
  const w = world(on, roster)
  await start($)
  await w.clock.advance(1100)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const text = await words(ui)
  expect(text).toContain('에이전트 3 · 작업 중 1 · 대기 1')
  expect(text).toMatch(/1 Plan 대기 중/)
  expect(text).toMatch(/2 Explore 실패/)
  expect(text).toMatch(/└ .*3 claude 생각하는 중/)
  await ui.unmount()

  // one that leaves the roster has ended
  w.roster.splice(0)
  await w.clock.advance(1100)
  const after = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await words(after)).toContain('에이전트 3 · 작업 중 0')
  await after.unmount()
})

test('a short pane folds what does not fit and still counts everyone', async ($, on) => {
  const roster = Array.from({ length: 14 }, (_, i) => ({
    id: `r${i}`, type: 'Explore', description: `일 ${i}`, kind: 'local_agent',
    status: i < 6 ? 'completed' : 'running',
  }))
  const w = world(on, roster)
  await start($)
  await w.clock.advance(1100)

  const short = { ...PANE, props: { ...PANE.props, scroll: { offset: 0, bodyRows: 22 } } }
  const ui = await $.ui.mount({ ...short, surface: 'terminal' })
  const text = await words(ui)
  expect(text).toContain('에이전트 14 · 작업 중 8')
  expect(text).toContain('끝난 에이전트 6개')
  expect(text).toMatch(/\+\d+개 더/)
  expect(text).toContain('주간')
  await ui.unmount()
})

test('only the latest finished agents keep their own row', async ($, on) => {
  const roster = Array.from({ length: 6 }, (_, i) => ({
    id: `r${i}`, type: 'Explore', description: `일 ${i}`, kind: 'local_agent', status: 'completed',
  }))
  const w = world(on, roster)
  await start($)
  await w.clock.advance(1100)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const text = await words(ui)
  expect(text).toContain('에이전트 6 · 작업 중 0')
  expect(text).toContain('끝난 에이전트 3개')
  await ui.unmount()
})

test('English on request, and on a surface without a picture', { options: { language: 'en' } }, async ($, on) => {
  const w = world(on)
  await start($)
  const call = $.tool.call({ tool: 'Grep', pattern: 'login', hold: true } as any)
  await w.clock.settle()

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const text = await words(ui)
  expect(text).toContain('Searching · login')
  expect(text).toContain('AGENTS 0')
  await ui.unmount()

  w.release()
  await call
})
