import { expect, mock, test } from 'claude-code/testing'

const PANE = {
  plugin: 'pixel',
  component: 'Pane',
  requestId: 'pixel',
  props: {
    title: 'Pixel',
    isFocused: false,
    bodyColumns: 58,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

/** Stands in for the engine: answers what the mod asks of it, and holds every tool call open. */
const world = (on: any, roster: any[] = []) => {
  const held: (() => void)[] = []
  const clock = mock.clock(on, { now: 1000 })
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

/** Every word on the pane in reading order, one space apart. */
const words = async (ui: any): Promise<string> =>
  (await ui.findAll({ type: 'Text' })).map((t: any) => t.text.trim()).filter(Boolean).join(' ')

test('each parallel agent shows its own work', async ($, on) => {
  const w = world(on)
  await start($)
  await $.turn.start({ text: 'go', turnId: 'm1' })
  await spawn($, 1, 'Explore', 'find the auth code')
  await spawn($, 2, 'general-purpose', 'write tests')
  const calls = [
    $.tool.call({ tool: 'Read', file_path: '/proj/src/로그인.ts', agentId: 'id-t1', hold: true } as any),
    $.tool.call({ tool: 'Bash', command: 'npm test', description: 'Run tests', agentId: 'id-t2', hold: true } as any),
    $.tool.call({ tool: 'Edit', file_path: '/proj/src/app.ts', old_string: 'a', new_string: 'b', hold: true } as any),
  ]
  await w.clock.settle()

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const text = await words(ui)
  expect(text).toContain('2 working')
  expect(text).toContain('main Edit app.ts')
  expect(text).toContain('Explore Read 로그인.ts')
  expect(text).toContain('general Run Run tests')
  expect(text).toContain('find the auth code')
  await ui.unmount()

  w.release()
  await Promise.all(calls)
})

test('two agents of one type are told apart by number', async ($, on) => {
  world(on)
  await start($)
  await spawn($, 1, 'Explore', 'one')
  await spawn($, 2, 'Explore', 'two')

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const text = await words(ui)
  expect(text).toContain('Explore 1')
  expect(text).toContain('Explore 2')
  await ui.unmount()
})

test('a subagent finishing does not end the main turn', async ($, on) => {
  world(on)
  await start($)
  await $.turn.start({ text: 'go', turnId: 'm1' })
  await spawn($, 1, 'Explore', 'look')
  await $.turn.start({ text: 'p', turnId: 's1', agentId: 'id-t1' } as any)
  await finishTurn($, 'id-t1')

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const text = await words(ui)
  expect(text).toContain('Explore Done')
  expect(text).toContain('main Think')
  await ui.unmount()
})

test("the engine's roster says who is waiting, failed or done", async ($, on) => {
  const roster = [
    { id: 'a', type: 'Plan', description: 'design', status: 'waiting', kind: 'local_agent' },
    { id: 'b', type: 'Explore', description: 'search', status: 'failed', kind: 'local_agent' },
    { id: 'c', type: 'claude', description: 'part', status: 'running', kind: 'local_agent', parentId: 'a' },
  ]
  const w = world(on, roster)
  await start($)
  await w.clock.advance(1100)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const text = await words(ui)
  expect(text).toContain('1 working, 1 waiting')
  expect(text).toContain('Plan Wait')
  expect(text).toContain('Explore Failed')
  expect(text).toContain('↳ claude Think')
  await ui.unmount()

  // one that leaves the roster has ended
  w.roster.splice(0)
  await w.clock.advance(1100)
  const after = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await words(after)).toContain('claude Done')
  await after.unmount()
})

test('a short pane folds what does not fit and still counts everyone', async ($, on) => {
  const roster = Array.from({ length: 16 }, (_, i) => ({
    id: `r${i}`, type: 'Explore', description: `job ${i}`, kind: 'local_agent',
    status: i < 6 ? 'completed' : 'running',
  }))
  const w = world(on, roster)
  await start($)
  await w.clock.advance(1100)

  const short = { ...PANE, props: { ...PANE.props, scroll: { offset: 0, bodyRows: 22 } } }
  const ui = await $.ui.mount({ ...short, surface: 'terminal' })
  const text = await words(ui)
  expect(text).toContain('10 working')
  expect(text).toContain('6 more finished')
  expect(text).toMatch(/\+\d+ more(?! finished)/)
  expect(text).toContain('Week')
  await ui.unmount()
})

test('only the latest finished agents keep their own row', async ($, on) => {
  const roster = Array.from({ length: 6 }, (_, i) => ({
    id: `r${i}`, type: 'Explore', description: `job ${i}`, kind: 'local_agent', status: 'completed',
  }))
  const w = world(on, roster)
  await start($)
  await w.clock.advance(1100)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const text = await words(ui)
  expect(text).toContain('6 total')
  expect(text).toContain('3 more finished')
  await ui.unmount()
})

test('files are grouped by folder, and a surface without a picture still has the words', async ($, on) => {
  const w = world(on)
  await start($)
  await $.tool.call({ tool: 'Read', file_path: '/p/shop/src/auth/token.ts' } as any)
  await $.tool.call({ tool: 'Read', file_path: '/p/shop/src/app.ts' } as any)
  const call = $.tool.call({ tool: 'Grep', pattern: 'login', hold: true } as any)
  await w.clock.settle()

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const text = await words(ui)
  expect(text).toContain('main Search login')
  expect(text).toContain('auth/')
  expect(text).toContain('token.ts')
  await ui.unmount()

  w.release()
  await call
})
