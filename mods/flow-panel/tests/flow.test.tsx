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

const leader = (name: string) => view().leaders.find(one => one.name === name)!
const agent = (leaderName: string, name: string) =>
  [...leader(leaderName).steps.flat(), ...leader(leaderName).onDemand].find(one => one.name === name)!

describe('model', () => {
  test('only the latest round of a leader is shown', async () => {
    expect(agent('refiner', 'reader').count).toBe(1)
    expect(leader('refiner').round).toBe(2)
  })

  test('an executor that ran three times shows its count', async () => {
    const planner = agent('refiner', 'planner')
    expect(planner.state).toBe('done')
    expect(planner.count).toBe(3)
  })

  test('repeated stops of one agent count once', async () => {
    expect(agent('refiner', 'planner').count).toBe(3)
    expect(leader('refiner').state).toBe('approved')
  })

  test('a skip from the leader result carries its reason', async () => {
    const mapper = agent('refiner', 'mapper')
    expect(mapper.state).toBe('skipped')
    expect(mapper.reason).toBe('no code to map')
  })

  test('a rejected leader shows its verdict and reason', async () => {
    expect(leader('gate').state).toBe('rejected')
    expect(leader('gate').reason).toBe('criterion 2 cannot be proven')
  })

  test('running, done, waiting and on demand executors of a live leader', async () => {
    expect(leader('checker').state).toBe('running')
    expect(agent('checker', 'prober').state).toBe('running')
    expect(agent('checker', 'prober').startedAt).toBe(START + 32000)
    expect(agent('checker', 'runner').state).toBe('done')
    expect(agent('checker', 'closer').state).toBe('waiting')
    expect(agent('checker', 'helper').onDemand).toBe(true)
  })

  test('an executor with no start before a later step started is not run', async () => {
    const events = parseEvents(EVENTS).filter(one => one.agent_id !== 'x6' && one.agent !== 'refiner')
    const built = buildView(FLOW, STATE, [{ event: 'subagent_start', agent: 'refiner', agent_id: 'L9' }, ...events], TASK, START)
    if (built.status !== 'run') throw new Error('no run')
    const refiner = built.leaders.find(one => one.name === 'refiner')!
    expect(refiner.steps[0]!.find(one => one.name === 'mapper')!.state).toBe('not-run')
    expect(refiner.steps[2]![0]!.state).toBe('waiting')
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
  const world = (on: On, files: Record<string, string>) => {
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
    on('ui.panes', () => ({ value: [] }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    mock.clock(on, { now: START + 45000 })
  }

  test('the command opens the pane on the fixture run', async ($, on) => {
    world(on, FILES)
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    await $.command.run(FLOW_COMMAND)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Text', text: /DEMO-7 · stage checker/ }))?.text).toBe('DEMO-7 · stage checker')
    expect(await ui.find({ type: 'Text', text: /waiting for your answer/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /planner ×3/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /no code to map/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /prober running 0:13/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /reason: criterion 2 cannot be proven/ })).toBeDefined()
    await ui.unmount()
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
})
