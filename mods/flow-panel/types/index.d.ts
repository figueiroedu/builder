export type CardState = 'waiting' | 'running' | 'done' | 'skipped' | 'not-run'

export type Card = {
  name: string
  color: string
  state: CardState
  onDemand: boolean
  reason?: string
  startedAt?: number
  endedAt?: number
}

export type Verdict = 'approved' | 'rejected' | 'blocked'

export type StageChip = {
  name: string
  color: string
  state: 'waiting' | 'running' | Verdict
}

export type Focus = {
  name: string
  color: string
  round: number
  verdict: Verdict | null
  reason?: string
  repos: { repo: string; verdict: string }[]
  instances: { startedAt: number; endedAt?: number }[]
  steps: Card[][]
}

export type FlowView =
  | { status: 'idle'; note: string; at: number }
  | {
      status: 'run'
      task: string
      stage: string | null
      awaitingUser: boolean
      pipeline: StageChip[]
      focus: Focus | null
      support: Card[]
      at: number
    }

declare module 'claude-code' {
  interface PluginState {
    'flow-panel': { view: Shaped<FlowView> }
  }
}
