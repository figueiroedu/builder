import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Card, FlowView, StageChip } from '../types'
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

async function start($: EngineInterface) {
  await refresh($)
  stop()
  timer = $.clock.every(TICK_MS, () => void refresh($))
}

const isOpen = async ($: EngineInterface) => (await $.ui.panes()).some(pane => pane.id === PANE)

const elapsed = (from: number | undefined, at: number) => {
  const seconds = Math.max(0, Math.round((at - (from ?? at)) / 1000))

  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

const MIN_CARD = 21
const MAX_CARD = 28

function cardWidth(columns: number) {
  const perRow = Math.max(1, Math.floor((columns + 1) / (MIN_CARD + 1)))

  return Math.max(MIN_CARD, Math.min(MAX_CARD, Math.floor((columns + 1) / perRow) - 1))
}

function breakName(name: string, room: number): string[] {
  if (name.length <= room) return [name]
  const cut = name.lastIndexOf('-', room - 1)
  if (cut <= 0) return [name.slice(0, room - 1) + '…']

  return [name.slice(0, cut + 1), ...breakName(name.slice(cut + 1), room)]
}

const MARK: Record<Card['state'] | StageChip['state'], string> = {
  waiting: '·',
  running: '●',
  done: '✓',
  skipped: '–',
  'not-run': '?',
  approved: '✓',
  rejected: '✗',
  blocked: '■',
}

const WORD: Record<Card['state'], string> = {
  waiting: 'waiting',
  running: 'running',
  done: 'done',
  skipped: 'skipped',
  'not-run': 'not run',
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    root = e.cwd
    await $.command.register({ name: 'flow', description: 'Open or close the Builder flow panel' })
    if (await isOpen($)) await start($)

    return next(e)
  })

  on('command.run', { command: 'flow' }, async $ => {
    if (await isOpen($)) {
      stop()
      await $.ui.close({ id: PANE })

      return { text: 'Flow panel closed.', isTextDisplayOnly: true }
    }
    if (!root) root = await $.session.cwd()
    await start($)
    await $.ui.open({ id: PANE, title: 'Builder flow', columns: 100 })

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
    const CARD_WIDTH = cardWidth(e.props.bodyColumns)
    const room = CARD_WIDTH - 2
    const span = (from?: number, to?: number) => (from === undefined ? '' : ` · ${elapsed(from, to ?? at)}`)

    const card = (item: Card) => {
      const quiet = item.state === 'waiting' || item.state === 'not-run' || item.state === 'skipped'
      const time = item.state === 'running' || item.state === 'done' ? span(item.startedAt, item.endedAt) : ''

      return (
        <Box flexDirection="column" width={CARD_WIDTH} borderStyle="round" borderColor={item.color} borderDimColor={quiet}>
          {breakName(item.name, room).map(part => (
            <Text color={item.color} bold={item.state === 'running'} dimColor={quiet}>
              {part}
            </Text>
          ))}
          <Text wrap="truncate-end" dimColor={item.state !== 'running'}>
            {`${MARK[item.state]} ${WORD[item.state]}${time}${item.onDemand ? ' · on demand' : ''}`}
          </Text>
          {item.reason && <Text dimColor>{item.reason}</Text>}
        </Box>
      )
    }

    const arrow = (
      <Box flexDirection="column" alignItems="center">
        <Text dimColor>│</Text>
        <Text dimColor>▼</Text>
      </Box>
    )

    const row = (cards: JSX.Element[]) => (
      <Box flexDirection="row" flexWrap="wrap" justifyContent="center" columnGap={1}>
        {cards}
      </Box>
    )

    const chip = (item: StageChip, index: number) => (
      <Text dimColor={item.state === 'waiting'}>
        {index > 0 && <Text dimColor>{' → '}</Text>}
        <Text color={item.color} bold={item.state === 'running'}>{`${MARK[item.state]} ${item.name}`}</Text>
      </Text>
    )

    const focus = current.focus
    const leaderCards = focus
      ? (focus.instances.length ? focus.instances : [{ startedAt: undefined, endedAt: undefined }]).map(one => {
          const running = one.startedAt !== undefined && one.endedAt === undefined
          const status = running ? 'running' : (focus.verdict ?? 'waiting')

          return (
            <Box flexDirection="column" width={CARD_WIDTH} borderStyle="double" borderColor={focus.color}>
              <Text wrap="truncate-end" color={focus.color} bold>
                {focus.name}
              </Text>
              <Text wrap="truncate-end">{`${running ? '▶' : MARK[focus.verdict ?? 'waiting']} ${status}${span(one.startedAt, one.endedAt)}`}</Text>
              <Text wrap="truncate-end" dimColor>
                {`round ${focus.round}${focus.repos.length ? ` · ${focus.repos.map(repo => repo.repo).join(', ')}` : ''}`}
              </Text>
            </Box>
          )
        })
      : []

    return (
      <Box flexDirection="column">
        <Text bold wrap="truncate-end">
          {`${current.task} · stage ${current.stage ?? 'none'}`}
        </Text>
        <Text color={current.awaitingUser ? 'warning' : undefined} dimColor={!current.awaitingUser}>
          {current.awaitingUser ? '! waiting for your answer' : 'not waiting for you'}
        </Text>
        <Box flexDirection="row" flexWrap="wrap" marginTop={1}>
          {current.pipeline.map(chip)}
        </Box>
        <Box flexDirection="column" alignItems="center" marginTop={1}>
          {row([
            <Box flexDirection="column" width={CARD_WIDTH} borderStyle="round">
              <Text bold>root</Text>
              <Text dimColor>drives the flow</Text>
            </Box>,
            ...current.support.map(card),
          ])}
          {focus && arrow}
          {focus && row(leaderCards)}
          {focus?.reason && <Text dimColor>{`reason: ${focus.reason}`}</Text>}
          {focus?.steps.flatMap(cards => [arrow, row(cards.map(card))])}
        </Box>
      </Box>
    )
  })
}
