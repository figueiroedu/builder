export type AgentState = 'waiting' | 'running' | 'done' | 'skipped' | 'not-run'

export type AgentView = {
  name: string
  color: string
  state: AgentState
  count: number
  onDemand: boolean
  reason?: string
  startedAt?: number
}

export type LeaderView = {
  name: string
  color: string
  state: 'waiting' | 'running' | 'approved' | 'rejected' | 'blocked'
  round: number
  verdict: 'approved' | 'rejected' | 'blocked' | null
  reason?: string
  repos: { repo: string; verdict: string }[]
  startedAt?: number
  steps: AgentView[][]
  onDemand: AgentView[]
}

export type FlowView =
  | { status: 'idle'; note: string; at: number }
  | {
      status: 'run'
      task: string
      stage: string | null
      awaitingUser: boolean
      leaders: LeaderView[]
      support: AgentView[]
      at: number
    }

declare module 'claude-code' {
  interface PluginState {
    'flow-panel': { view: Shaped<FlowView> }
  }
}
