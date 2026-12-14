import type { Register } from 'claude-code'

import { resolveLang, WORDS, type Lang } from './i18n'
import { createModel, isEnded, MAIN, type Act } from './model'
import { panel, type Limit } from './panel'
import { C, createStage, STAGE_ROWS, type Mood, type Scene } from './stage'

const PANE = 'pixel'
const KEY = 'mc'
const FRAME_MS = 66
const TICK_MS = 1000

export const register: Register = (on, options) => {
  // session-lifetime state; a reload starts over
  const model = createModel()
  const stage = createStage()
  const limits: { five?: Limit; week?: Limit } = {}
  let lang: Lang = 'en'
  let ctxPct: number | undefined
  let sessionStart = Date.now()
  let geom = { cols: 48, rows: 30 }
  let turnActive = false
  let holdAct: Act | undefined
  let holdUntil = 0
  let errUntil = 0
  let succUntil = 0
  let doneUntil = 0
  let lastActivity = Date.now()
  let timers: { cancel: () => void }[] = []

  const moodOf = (act: Act): Mood =>
    act.verb === 'edit' || act.verb === 'write' ? 'editing'
      : act.verb === 'run' ? 'running'
      : act.verb === 'delegate' ? 'spawn'
      : 'reading'

  /** The big character is the main loop alone; subagents are the small ones. */
  const scene = (now: number): Scene => {
    const main = model.main()
    const current = main.open[main.open.length - 1]
    const mood: Mood = errUntil > now ? 'error'
      : current ? moodOf(current)
      : holdAct && holdUntil > now ? moodOf(holdAct)
      : doneUntil > now ? 'done'
      : succUntil > now ? 'success'
      : turnActive ? 'thinking'
      : now - lastActivity > 25000 ? 'sleep'
      : 'idle'
    const minions = [...model.agents.values()]
      // a finished one stays long enough to be seen ticking off
      .filter(a => a.id !== MAIN && (!isEnded(a.status) || now - (a.ended ?? 0) < 6000))
      // working ones first: the stage has few places
      .sort((a, b) => Number(isEnded(a.status)) - Number(isEnded(b.status)) || a.num - b.num)
      .map(a => ({
        num: a.num,
        born: a.born,
        error: a.errorUntil > now,
        state: a.status === 'completed' ? ('done' as const)
          : a.status === 'failed' || a.status === 'killed' ? ('failed' as const)
          : a.status === 'running' ? ('running' as const)
          : ('waiting' as const),
      }))
    return { mood, minions }
  }

  const frameCells = () => {
    const now = Date.now()
    return stage.cells(geom.cols, scene(now), now)
  }

  const setLimits = (rls: readonly { kind: string; percentUsed: number; resetsAt?: string }[]) => {
    limits.five = undefined
    limits.week = undefined
    for (const r of rls) {
      if (r.kind === 'five_hour') limits.five = { used: r.percentUsed, resetsAt: r.resetsAt }
      else if (r.kind === 'seven_day') limits.week = { used: r.percentUsed, resetsAt: r.resetsAt }
    }
  }

  on('session.start', async ($, e, next) => {
    let preferred: unknown
    try {
      preferred = await $.settings.read({ key: 'language' })
    } catch {
      preferred = undefined
    }
    lang = resolveLang(options.language, [
      preferred,
      await $.env.get('LC_ALL'),
      await $.env.get('LANG'),
      Intl.DateTimeFormat().resolvedOptions().locale,
    ])
    await $.command.register({ name: 'pixel', description: WORDS[lang].command })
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

    for (const t of timers) t.cancel()
    timers = [
      $.clock.every(FRAME_MS, () => {
        stage.step()
        void $.ui.blit({ requestId: PANE, key: KEY, cells: frameCells() }).catch(() => {})
      }),
      // the roster says who waits or has ended; the redraw moves the elapsed times
      $.clock.every(TICK_MS, () => {
        void $.agent.list()
          .then(list => model.sync(list, Date.now()))
          .catch(() => {})
          .finally(() => $.ui.invalidate('ui.render'))
      }),
    ]
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    // /clear starts a new conversation in the same process, with no session.start
    if (e.reason === 'clear') {
      model.reset()
      turnActive = false
      holdAct = undefined
      sessionStart = Date.now()
      $.ui.invalidate('ui.render')
    }
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    setLimits(e.rateLimits)
    if (typeof e.context?.percent === 'number') ctxPct = e.context.percent
    return next(e)
  })

  on('command.run', { command: 'pixel' }, async $ => {
    await $.ui.open({ id: PANE, title: 'Pixel', backgroundColor: 'transparent' })
    return { text: WORDS[lang].opened }
  })

  // turns of the main loop and of each subagent raise the same events: tell them apart
  on('turn.start', async ($, e, next) => {
    const now = Date.now()
    lastActivity = now
    if (e.agentId === undefined) turnActive = true
    model.turnStart(e.agentId ?? MAIN, now)
    $.ui.invalidate('ui.render')
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const now = Date.now()
    lastActivity = now
    model.turnEnd(e.agentId ?? MAIN, e.reason, now)
    if (e.agentId === undefined) {
      turnActive = false
      doneUntil = now + 2500
      stage.jump()
      stage.burst(0xffe27a, 12, 1.1)
      stage.burst(0xffffff, 6, 0.7)
    } else stage.burst(C.edited, 6, 0.7)
    $.ui.invalidate('ui.render')
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const now = Date.now()
    lastActivity = now
    const agentId = e.agentId ?? MAIN
    const act = model.start(agentId, e as unknown as Record<string, unknown>, now)
    if (agentId === MAIN) {
      holdAct = act
      holdUntil = now + 900
    }
    $.ui.invalidate('ui.render')

    const finish = (ok: boolean) => {
      const t = Date.now()
      lastActivity = t
      model.finish(act, ok, t)
      if (!ok) {
        if (agentId === MAIN) errUntil = t + 1100
        stage.burst(C.error, 10, 1)
      } else if (act.verb === 'edit' || act.verb === 'write') {
        if (agentId === MAIN) {
          succUntil = t + 600
          stage.jump()
        }
        stage.burst(C.edited, 8, 0.9)
      }
      $.ui.invalidate('ui.render')
    }
    try {
      const r: any = await next(e)
      finish(!(r && (r.deny || r.isError || r.is_error || r.result?.is_error)))
      return r
    } catch (err) {
      finish(false)
      throw err
    }
  }).catch(($, e, next) => next(e)) // an observer must never block the tool

  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    if (!r.deny && r.agentId) {
      model.spawn({ id: r.agentId, type: e.subagentType, desc: e.description ?? '', parentId: e.parentAgentId }, Date.now())
      stage.jump()
      stage.burst(C.agent, 8, 0.9, 4)
      $.ui.invalidate('ui.render')
    }
    return r
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e) as any
    const { Box, Raster } = ui
    // size to the pane body the surface actually gave us; anything taller is clipped
    const props: any = e.props
    const total = e.viewport?.columns ?? 160
    const bodyCols = Number(props?.bodyColumns) || Math.floor(total * 0.38)
    const bodyRows = Number(props?.scroll?.bodyRows) || (e.viewport?.rows ?? 40) - 6
    geom = {
      cols: Math.max(30, Math.min(120, bodyCols)),
      rows: Math.max(18, Math.min(60, bodyRows)),
    }
    const now = Date.now()
    // only the terminal has Raster; elsewhere the words alone say everything
    const picture = e.surface === 'terminal'
    return (
      <Box flexDirection="column">
        {picture ? <Raster key={KEY} columns={geom.cols} rows={STAGE_ROWS} cells={frameCells()} /> : null}
        {panel(ui, {
          model,
          lang,
          cols: geom.cols,
          rows: geom.rows - (picture ? STAGE_ROWS : 0),
          now,
          sessionStart,
          ctxPct,
          limits,
        })}
      </Box>
    )
  })
}
