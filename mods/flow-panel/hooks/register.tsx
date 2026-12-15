import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { AgentView, FlowView, LeaderView } from '../types'
import { buildView, parseEvents } from './model'
import type { FlowEvent } from './model'

const PANE = 'flow'
const TICK_MS = 2000
const CHUNK = 2 * 1024 * 1024
const KEPT = new Set(['dispatch', 'subagent_start', 'subagent_stop', 'leader_result', 'leader_result_converted'])

const view = atom({ plugin: 'flow-panel', key: 'view' } as const, { status: 'idle', note: 'Loading…', at: 0 } as FlowView, {
  shape: 'view-1',
})

let root = ''
let timer: { cancel: () => void } | null = null
let task = ''
let seen = 0
let partial = ''
let events: FlowEvent[] = []

const readJson = async ($: EngineInterface, path: string) => JSON.parse(await $.fs.read(path))

async function exists($: EngineInterface, path: string) {
  try {
    await $.fs.stat(path)

    return true
  } catch {
    return false
  }
}

async function appended($: EngineInterface, path: string) {
  let size = 0
  try {
    size = (await $.fs.stat(path)).size
  } catch {
    return
  }
  if (size < seen) {
    seen = 0
    partial = ''
    events = []
  }
  while (seen < size) {
    const length = Math.min(CHUNK, size - seen)
    const lines = (partial + (await $.fs.read(path, { offset: seen, length }))).split('\n')
    seen += length
    partial = lines.pop() ?? ''
    events.push(...parseEvents(lines.filter(line => KEPT.has(line.match(/"event":"([a-z_]+)"/)?.[1] ?? '')).join('\n')))
  }
}

async function snapshot($: EngineInterface): Promise<FlowView> {
  const at = await $.clock.now()
  const idle = (note: string): FlowView => ({ status: 'idle', note, at })
  if (await exists($, `${root}/runs/.maintenance/${await $.session.id()}`)) return idle('No active run (maintenance session).')
  let active = ''
  try {
    active = (await $.fs.read(`${root}/runs/.active`)).split('\n')[0]!.trim()
  } catch {
    active = ''
  }
  if (!active) return idle('No active run.')
  if (active !== task) {
    task = active
    seen = 0
    partial = ''
    events = []
  }
  let flow
  try {
    flow = await readJson($, `${root}/harness/flow.json`)
  } catch {
    return idle('No harness/flow.json in this folder.')
  }
  const state = await readJson($, `${root}/runs/${task}/state.json`).catch(() => ({}))
  await appended($, `${root}/runs/${task}/events.jsonl`)

  return buildView(flow, state, events, task, at)
}

async function refresh($: EngineInterface) {
  const next = await snapshot($)
  await update($, view, () => next)
}

function stop() {
  timer?.cancel()
  timer = null
}

const elapsed = (from: number | undefined, at: number) => {
  const seconds = Math.max(0, Math.round((at - (from ?? at)) / 1000))

  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

const AGENT_MARK: Record<AgentView['state'], string> = {
  waiting: '·',
  running: '●',
  done: '✓',
  skipped: '–',
  'not-run': '?',
}

const LEADER_MARK: Record<LeaderView['state'], string> = {
  waiting: '·',
  running: '▶',
  approved: '✓',
  rejected: '✗',
  blocked: '■',
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    root = e.cwd
    await $.command.register({ name: 'flow', description: 'Open or close the Builder flow panel' })

    return next(e)
  })

  on('command.run', { command: 'flow' }, async $ => {
    const open = (await $.ui.panes()).some(pane => pane.id === PANE)
    if (open) {
      stop()
      await $.ui.close({ id: PANE })

      return { text: 'Flow panel closed.', isTextDisplayOnly: true }
    }
    if (!root) root = await $.session.cwd()
    await refresh($)
    stop()
    timer = $.clock.every(TICK_MS, () => void refresh($))
    await $.ui.open({ id: PANE, title: 'Builder flow', columns: 72 })

    return { text: 'Flow panel opened.', isTextDisplayOnly: true }
  })

  on('ui.close', async ($, e, next) => {
    if (e.id === PANE) stop()

    return next(e)
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const current = await read($, view)
    if (current.status === 'idle') {
      return (
        <Box flexDirection="column">
          <Text dimColor>{current.note}</Text>
        </Box>
      )
    }
    const at = current.at

    const agent = (item: AgentView, step: string) => {
      const dim = item.state === 'waiting' || item.state === 'skipped' || item.state === 'not-run'
      const count = item.count > 1 ? ` ×${item.count}` : ''
      const detail =
        item.state === 'running'
          ? ` running ${elapsed(item.startedAt, at)}`
          : item.state === 'skipped'
            ? ' skipped'
            : item.state === 'not-run'
              ? ' not run'
              : item.state === 'waiting'
                ? ' waiting'
                : ''

      return (
        <Box flexDirection="column">
          <Text wrap="truncate-end">
            <Text dimColor>{`   ${step} `}</Text>
            <Text color={item.color} bold={item.state === 'running'}>
              {`${AGENT_MARK[item.state]} `}
            </Text>
            <Text color={item.color} dimColor={dim} strikethrough={item.state === 'skipped'} bold={item.state === 'running'}>
              {item.name}
            </Text>
            <Text dimColor={item.state !== 'running'}>{`${count}${detail}`}</Text>
          </Text>
          {item.state === 'skipped' && item.reason && <Text dimColor>{`       ${item.reason}`}</Text>}
        </Box>
      )
    }

    const leader = (item: LeaderView) => {
      const repos = item.repos.length ? ` · ${item.repos.map(one => `${one.repo} ${one.verdict}`).join(', ')}` : ''
      const status = item.state === 'running' ? `running ${elapsed(item.startedAt, at)}` : item.state
      const round = item.round ? ` · round ${item.round}` : ''
      const last = item.state === 'running' && item.verdict ? ` · last ${item.verdict}` : ''

      return (
        <Box flexDirection="column" marginTop={1}>
          <Text wrap="truncate-end">
            <Text color={item.color} bold>{`${LEADER_MARK[item.state]} ${item.name}`}</Text>
            <Text dimColor={item.state === 'waiting'}>{` ${status}${round}${last}${repos}`}</Text>
          </Text>
          {item.reason && <Text dimColor>{`   reason: ${item.reason}`}</Text>}
          {item.steps.flatMap((step, index) => step.map(exec => agent(exec, String(index + 1))))}
          {item.onDemand.map(exec => agent(exec, '*'))}
        </Box>
      )
    }

    return (
      <Box flexDirection="column">
        <Text bold wrap="truncate-end">
          {`${current.task} · stage ${current.stage ?? 'none'}`}
        </Text>
        <Text color={current.awaitingUser ? 'warning' : undefined} dimColor={!current.awaitingUser}>
          {current.awaitingUser ? '! waiting for your answer' : 'not waiting for you'}
        </Text>
        {current.leaders.map(leader)}
        <Box flexDirection="column" marginTop={1}>
          <Text dimColor>support</Text>
          {current.support.map(item => agent(item, ' '))}
        </Box>
      </Box>
    )
  })
}
