import type { On } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'

import { buildView, parseEvents } from '../hooks/model'
import { PALETTE } from '../hooks/palette.mjs'
import { EVENTS, FILES, FLOW, ROOT, START, STATE, TASK } from './fixture'

const PANE = {
  plugin: 'flow-panel',
  component: 'Pane',
  requestId: 'flow',
  props: {
    title: 'Builder flow',
    isFocused: false,
    bodyColumns: 80,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 60 },
    view: {},
  },
} as const

const view = () => {
  const built = buildView(FLOW, STATE, parseEvents(EVENTS), TASK, START + 45000)
  if (built.status !== 'run') throw new Error('no run')

  return built
}

const focusOf = (events: ReturnType<typeof parseEvents>) => {
  const built = buildView(FLOW, STATE, events, TASK, START + 45000)
  if (built.status !== 'run' || !built.focus) throw new Error('no focus')

  return built.focus
}

const refinerOnly = () => focusOf(parseEvents(EVENTS).filter(one => (one.ts ?? '') < '2026-01-01T09:00:20'))

describe('model', () => {
  test('the graph focuses on the running leader', async () => {
    expect(view().focus?.name).toBe('checker')
    expect(view().focus?.instances).toEqual([{ startedAt: START + 31000, endedAt: undefined }])
  })

  test('parallel executors are separate cards in one step, running and done', async () => {
    const [first] = view().focus!.steps
    expect(first!.map(card => `${card.name} ${card.state}`)).toEqual(['runner done', 'prober running'])
    expect(first![0]!.endedAt).toBe(START + 40000)
    expect(first![1]!.startedAt).toBe(START + 32000)
  })

  test('an executor that ran three times is three cards, repeated stops count once', async () => {
    const planners = refinerOnly().steps[1]!
    expect(planners.length).toBe(3)
    expect(planners.every(card => card.state === 'done')).toBe(true)
    expect(planners[2]!.endedAt).toBe(START + 14000)
  })

  test('only the latest round of a leader is drawn', async () => {
    expect(refinerOnly().steps[0]!.filter(card => card.name === 'reader').length).toBe(1)
    expect(refinerOnly().round).toBe(2)
  })

  test('a skip from the leader result carries its reason', async () => {
    const mapper = refinerOnly().steps[0]!.find(card => card.name === 'mapper')!
    expect(mapper.state).toBe('skipped')
    expect(mapper.reason).toBe('no code to map')
  })

  test('a waiting executor and an on demand one that never ran', async () => {
    const steps = view().focus!.steps
    expect(steps[1]![0]!.state).toBe('waiting')
    expect(steps.length).toBe(2)
  })

  test('an executor with no start before a later step started is not run', async () => {
    const events = parseEvents(EVENTS).filter(one => (one.ts ?? '') < '2026-01-01T09:00:19' && one.agent !== 'writer')
    const steps = focusOf([...events, { ts: '2026-01-01T09:00:18.000Z', event: 'subagent_start', agent: 'writer', agent_id: 'w1' }]).steps
    expect(steps[0]!.find(card => card.name === 'mapper')!.state).toBe('not-run')
  })

  test('the pipeline marks each stage and the rejected gate keeps its reason', async () => {
    const built = view()
    expect(built.pipeline.map(chip => `${chip.name} ${chip.state}`)).toEqual(['refiner approved', 'gate rejected', 'checker running'])
    const gate = focusOf(parseEvents(EVENTS).filter(one => (one.ts ?? '') < '2026-01-01T09:00:30'))
    expect(gate.name).toBe('gate')
    expect(gate.verdict).toBe('rejected')
    expect(gate.reason).toBe('criterion 2 cannot be proven')
  })

  test('the header carries the task, the stage and the wait for the user', async () => {
    expect(view().task).toBe(TASK)
    expect(view().stage).toBe('checker')
    expect(view().awaitingUser).toBe(true)
  })
})

describe('palette', () => {
  test('no two agents share a color', async () => {
    const values = Object.values(PALETTE).map(value => value.toLowerCase())
    expect(new Set(values).size).toBe(values.length)
  })
})

const FLOW_COMMAND = {
  command: 'flow',
  args: '',
  origin: { kind: 'composer' },
  presentation: { isFullscreen: false, columns: 160 },
} as const

describe('pane', () => {
  const world = (on: On, files: Record<string, string>, panes: readonly { id: string }[] = []) => {
    const missing = (path: string) => {
      throw new Error(`ENOENT: ${path}`)
    }
    on('fs.read', (_, e) => {
      const text = files[e.path] ?? missing(e.path)
      const offset = e.offset ?? 0

      return { value: text.slice(offset, e.length === undefined ? undefined : offset + e.length) }
    })
    on('fs.stat', (_, e) => {
      const text = files[e.path] ?? missing(e.path)

      return { value: { kind: 'file', size: text.length, mtimeMs: 0, isLink: false } }
    })
    on('session.id', () => ({ value: 'session-1' }))
    on('session.cwd', () => ({ value: ROOT }))
    on('command.register', () => ({ value: { command: 'flow' } }))
    on('ui.panes', () => ({
      value: panes.map(pane => ({ ...pane, title: 'Builder flow', isShown: true, isFocused: false, isPlaced: true })),
    }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('session.start', (_, e) => ({ cwd: e.cwd }))

    return mock.clock(on, { now: START + 45000 })
  }

  test('the command opens the pane on the fixture run', async ($, on) => {
    world(on, FILES)
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    await $.command.run(FLOW_COMMAND)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Text', text: /DEMO-7 · stage checker/ }))?.text).toBe('DEMO-7 · stage checker')
    expect(await ui.find({ type: 'Text', text: /waiting for your answer/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^▶ running · 0:14$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^● running · 0:13$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^✓ done · 0:08$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /✗ gate/ })).toBeDefined()
    await ui.unmount()
    const narrow = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 47 }, surface: 'terminal' })
    expect(await narrow.find({ type: 'Text', text: /^prober$/ })).toBeDefined()
    await narrow.unmount()
  })

  test('with no active run the pane says so', async ($, on) => {
    world(on, { ...FILES, [`${ROOT}/runs/.active`]: '' })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    await $.command.run(FLOW_COMMAND)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Text' }))?.text).toBe('No active run.')
    await ui.unmount()
  })

  test('in the maintenance session the pane shows no active run', async ($, on) => {
    world(on, { ...FILES, [`${ROOT}/runs/.maintenance/session-1`]: 'now\n' })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    await $.command.run(FLOW_COMMAND)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Text' }))?.text).toBe('No active run (maintenance session).')
    await ui.unmount()
  })

  test('after a reload the pane left open keeps refreshing', async ($, on) => {
    const clock = world(on, FILES, [{ id: 'flow' }])
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(await ui.find({ type: 'Text', text: /^● running · 0:13$/ })).toBeDefined()
    await clock.advance(4000)
    expect(await ui.find({ type: 'Text', text: /^● running · 0:17$/ })).toBeDefined()
    await ui.unmount()
  })
})
