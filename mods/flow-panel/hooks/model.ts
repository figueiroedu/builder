import type { Card, FlowView, Focus, StageChip, Verdict } from '../types'

import { PALETTE } from './palette.mjs'

type Flow = {
  pipeline: string[]
  leaders: Record<string, { executors: string[]; steps: string[][]; on_demand?: string[]; per_repo?: boolean }>
  support?: Record<string, unknown>
}

type Stage = { verdict?: string | null; rounds?: number; last_reason?: string | null; by_repo?: Record<string, string> }

type State = { stage?: string | null; awaiting_user?: boolean; stages?: Record<string, Stage> }

export type FlowEvent = {
  ts?: string
  event?: string
  agent?: string
  agent_id?: string | null
  child?: string
  executors?: { name?: string; state?: string; reason?: string | null }[]
}

type Instance = { name: string; startedAt: number; endedAt?: number }

type Run = { instances: Map<string, Instance>; skipped: Map<string, string> }

type Track = {
  run: Run
  expected: number
  open: Map<string, number>
  rounds: { id: string; startedAt: number; endedAt?: number }[]
  lastActivity: number
}

const VERDICTS: string[] = ['approved', 'rejected', 'blocked']

const color = (name: string) => PALETTE[name] ?? 'subtle'

const newRun = (): Run => ({ instances: new Map(), skipped: new Map() })

const time = (ts?: string) => {
  const at = ts ? Date.parse(ts) : NaN

  return Number.isNaN(at) ? 0 : at
}

export function parseEvents(text: string): FlowEvent[] {
  const events: FlowEvent[] = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      events.push(JSON.parse(line))
    } catch {
      continue
    }
  }

  return events
}

const ranCard = (one: Instance, onDemand: boolean): Card => ({
  name: one.name,
  color: color(one.name),
  state: one.endedAt === undefined ? 'running' : 'done',
  onDemand,
  startedAt: one.startedAt,
  endedAt: one.endedAt,
})

function stepOf(steps: string[][], instances: Instance[]) {
  const firstStart = (index: number, except: string) =>
    Math.min(Infinity, ...instances.filter(one => one.name !== except && steps[index]!.includes(one.name)).map(one => one.startedAt))
  const slot = new Map<Instance, number>()
  for (const one of instances) {
    const where = steps.flatMap((step, index) => (step.includes(one.name) ? [index] : []))
    let chosen = where[0] ?? -1
    for (let j = 1; j < where.length; j += 1) {
      const between = Array.from({ length: where[j]! - where[j - 1]! - 1 }, (_, k) => where[j - 1]! + 1 + k)
      if (Math.min(Infinity, ...between.map(index => firstStart(index, one.name))) <= one.startedAt) chosen = where[j]!
    }
    slot.set(one, chosen)
  }

  return slot
}

function stepCards(steps: string[][], run: Run): Card[][] {
  const instances = [...run.instances.values()].sort((a, b) => a.startedAt - b.startedAt)
  const slot = stepOf(steps, instances)
  const started = steps.map((_, index) => [...slot.values()].includes(index))

  return steps.map((step, index) =>
    step.flatMap(name => {
      const mine = instances.filter(one => one.name === name && slot.get(one) === index)
      if (mine.length) return mine.map(one => ranCard(one, false))
      const base = { name, color: color(name), onDemand: false }
      const reason = run.skipped.get(name)
      if (reason !== undefined && !instances.some(one => one.name === name)) return [{ ...base, state: 'skipped' as const, reason }]
      if (started.slice(index + 1).some(Boolean)) return [{ ...base, state: 'not-run' as const }]

      return [{ ...base, state: 'waiting' as const }]
    }),
  )
}

export function buildView(flow: Flow, state: State, events: FlowEvent[], task: string, at: number): FlowView {
  const leaderOf = new Map<string, string>()
  for (const [leader, config] of Object.entries(flow.leaders)) {
    for (const name of config.executors) leaderOf.set(name, leader)
  }
  const support = Object.keys(flow.support ?? {})
  const supportRun = newRun()
  const tracks = new Map<string, Track>()
  for (const name of Object.keys(flow.leaders)) {
    tracks.set(name, { run: newRun(), expected: 0, open: new Map(), rounds: [], lastActivity: 0 })
  }
  const begin = (track: Track) => {
    if (track.open.size === 0 && track.expected === 0) {
      track.run = newRun()
      track.rounds = []
    }
  }
  const runOf = (agent: string) => (support.includes(agent) ? supportRun : tracks.get(leaderOf.get(agent) ?? '')?.run)

  for (const event of events) {
    const agent = event.agent ?? ''
    const id = event.agent_id ?? ''
    const when = time(event.ts)
    const track = tracks.get(event.event === 'dispatch' ? (event.child ?? '') : agent)
    if (event.event === 'dispatch') {
      if (!track) continue
      begin(track)
      track.expected += 1
      track.lastActivity = when
    } else if (event.event === 'subagent_start' && id) {
      if (track) {
        if (track.expected > 0) track.expected -= 1
        else begin(track)
        track.open.set(id, when)
        track.rounds.push({ id, startedAt: when })
        track.lastActivity = when
      } else {
        runOf(agent)?.instances.set(id, { name: agent, startedAt: when })
        const owner = tracks.get(leaderOf.get(agent) ?? '')
        if (owner) owner.lastActivity = when
      }
    } else if (event.event === 'subagent_stop' && id) {
      const one = runOf(agent)?.instances.get(id)
      if (one && one.endedAt === undefined) one.endedAt = when
    } else if ((event.event === 'leader_result' || event.event === 'leader_result_converted') && track) {
      if (id && !track.open.delete(id)) continue
      if (!id) track.open.clear()
      for (const round of track.rounds) {
        if (round.endedAt === undefined && (!id || round.id === id)) round.endedAt = when
      }
      track.lastActivity = when
      for (const entry of event.executors ?? []) {
        if (entry?.name && entry.state === 'skipped') track.run.skipped.set(entry.name, entry.reason ?? '')
      }
    }
  }

  const stages = state.stages ?? {}
  const verdictOf = (name: string) => {
    const verdict = stages[name]?.verdict ?? ''

    return VERDICTS.includes(verdict) ? (verdict as Verdict) : null
  }
  const pipeline: StageChip[] = flow.pipeline.map(name => ({
    name,
    color: color(name),
    state: tracks.get(name)!.open.size ? 'running' : (verdictOf(name) ?? 'waiting'),
  }))

  const active = flow.pipeline
    .filter(name => tracks.get(name)!.lastActivity > 0)
    .sort((a, b) => {
      const open = Number(tracks.get(b)!.open.size > 0) - Number(tracks.get(a)!.open.size > 0)

      return open || tracks.get(b)!.lastActivity - tracks.get(a)!.lastActivity
    })[0]

  let focus: Focus | null = null
  if (active) {
    const config = flow.leaders[active]!
    const track = tracks.get(active)!
    const stage = stages[active] ?? {}
    const verdict = track.open.size ? null : verdictOf(active)
    const onDemand = [...track.run.instances.values()]
      .filter(one => (config.on_demand ?? []).includes(one.name))
      .map(one => ranCard(one, true))
    focus = {
      name: active,
      color: color(active),
      round: stage.rounds ?? 0,
      verdict,
      reason: verdict && verdict !== 'approved' ? (stage.last_reason ?? undefined) : undefined,
      repos: Object.entries(stage.by_repo ?? {}).map(([repo, value]) => ({ repo, verdict: value })),
      instances: track.rounds.map(({ startedAt, endedAt }) => ({ startedAt, endedAt })),
      steps: [...stepCards(config.steps, track.run), ...(onDemand.length ? [onDemand] : [])],
    }
  }

  return {
    status: 'run',
    task,
    stage: state.stage ?? null,
    awaitingUser: state.awaiting_user === true,
    pipeline,
    focus,
    support: [...supportRun.instances.values()].map(one => ranCard(one, false)),
    at,
  }
}
