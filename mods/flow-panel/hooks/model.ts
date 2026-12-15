import type { AgentView, FlowView, LeaderView } from '../types'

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

type Run = { starts: Map<string, number>; stopped: Set<string>; skipped: Map<string, string> }

type Track = { run: Run; expected: number; open: Map<string, number> }

type Verdict = NonNullable<LeaderView['verdict']>

const VERDICTS: string[] = ['approved', 'rejected', 'blocked']

const color = (name: string) => PALETTE[name] ?? 'subtle'

const newRun = (): Run => ({ starts: new Map(), stopped: new Set(), skipped: new Map() })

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

function agentView(name: string, run: Run, owner: Map<string, string>, later: boolean, onDemand: boolean): AgentView {
  const ids = [...owner].filter(([, agent]) => agent === name).map(([id]) => id).filter(id => run.starts.has(id))
  const running = ids.filter(id => !run.stopped.has(id))
  const base = { name, color: color(name), count: ids.length, onDemand }
  if (running.length) {
    return { ...base, state: 'running', startedAt: Math.min(...running.map(id => run.starts.get(id) ?? 0)) }
  }
  if (ids.length) return { ...base, state: 'done' }
  const reason = run.skipped.get(name)
  if (reason !== undefined) return { ...base, state: 'skipped', reason }
  if (later) return { ...base, state: 'not-run' }

  return { ...base, state: 'waiting' }
}

export function buildView(flow: Flow, state: State, events: FlowEvent[], task: string, at: number): FlowView {
  const leaderOf = new Map<string, string>()
  for (const [leader, config] of Object.entries(flow.leaders)) {
    for (const name of config.executors) leaderOf.set(name, leader)
  }
  const support = Object.keys(flow.support ?? {})
  const supportRun = newRun()
  const tracks = new Map<string, Track>()
  for (const name of Object.keys(flow.leaders)) tracks.set(name, { run: newRun(), expected: 0, open: new Map() })
  const owner = new Map<string, string>()
  const begin = (track: Track) => {
    if (track.open.size === 0 && track.expected === 0) track.run = newRun()
  }
  const runOf = (agent: string) => (support.includes(agent) ? supportRun : tracks.get(leaderOf.get(agent) ?? '')?.run)

  for (const event of events) {
    const agent = event.agent ?? ''
    const id = event.agent_id ?? ''
    const track = tracks.get(event.event === 'dispatch' ? (event.child ?? '') : agent)
    if (event.event === 'dispatch') {
      if (!track) continue
      begin(track)
      track.expected += 1
    } else if (event.event === 'subagent_start' && id) {
      owner.set(id, agent)
      if (track) {
        if (track.expected > 0) track.expected -= 1
        else begin(track)
        track.open.set(id, time(event.ts))
      } else {
        runOf(agent)?.starts.set(id, time(event.ts))
      }
    } else if (event.event === 'subagent_stop' && id) {
      runOf(agent)?.stopped.add(id)
    } else if ((event.event === 'leader_result' || event.event === 'leader_result_converted') && track) {
      if (id && !track.open.delete(id)) continue
      if (!id) track.open.clear()
      for (const entry of event.executors ?? []) {
        if (entry?.name && entry.state === 'skipped') track.run.skipped.set(entry.name, entry.reason ?? '')
      }
    }
  }

  const stages = state.stages ?? {}
  const leaders: LeaderView[] = flow.pipeline.map(name => {
    const config = flow.leaders[name]!
    const track = tracks.get(name)!
    const stage = stages[name] ?? {}
    const startedStep = config.steps.map(step => step.some(exec => [...owner].some(([id, agent]) => agent === exec && track.run.starts.has(id))))
    const steps = config.steps.map((step, index) =>
      step.map(exec => agentView(exec, track.run, owner, startedStep.slice(index + 1).some(Boolean), false)),
    )
    const onDemand = (config.on_demand ?? []).map(exec => agentView(exec, track.run, owner, false, true))
    const running = track.open.size > 0
    const verdict = VERDICTS.includes(stage.verdict ?? '') ? (stage.verdict as Verdict) : null
    const repos = Object.entries(stage.by_repo ?? {}).map(([repo, value]) => ({ repo, verdict: value }))

    return {
      name,
      color: color(name),
      state: running ? 'running' : (verdict ?? 'waiting'),
      round: stage.rounds ?? 0,
      verdict,
      reason: verdict && verdict !== 'approved' ? (stage.last_reason ?? undefined) : undefined,
      repos,
      startedAt: running ? Math.min(...track.open.values()) : undefined,
      steps,
      onDemand,
    }
  })

  return {
    status: 'run',
    task,
    stage: state.stage ?? null,
    awaitingUser: state.awaiting_user === true,
    leaders,
    support: support.map(name => agentView(name, supportRun, owner, false, false)),
    at,
  }
}
