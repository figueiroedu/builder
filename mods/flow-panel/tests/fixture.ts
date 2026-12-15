export const ROOT = '/demo/builder'
export const TASK = 'DEMO-7'

export const FLOW = {
  pipeline: ['refiner', 'gate', 'checker'],
  leaders: {
    refiner: {
      executors: ['reader', 'mapper', 'planner', 'writer'],
      steps: [['reader', 'mapper'], ['planner'], ['writer']],
      on_demand: [],
      per_repo: false,
    },
    gate: {
      executors: ['judge-a', 'judge-b'],
      steps: [['judge-a', 'judge-b']],
      on_demand: [],
      per_repo: false,
    },
    checker: {
      executors: ['runner', 'prober', 'closer', 'helper'],
      steps: [['runner', 'prober'], ['closer']],
      on_demand: ['helper'],
      per_repo: false,
    },
  },
  support: { improver: {} },
}

export const STATE = {
  task: TASK,
  stage: 'checker',
  awaiting_user: true,
  stages: {
    refiner: { verdict: 'approved', rounds: 2, last_reason: null },
    gate: { verdict: 'rejected', rounds: 2, last_reason: 'criterion 2 cannot be proven' },
    checker: { verdict: null, rounds: 1, last_reason: null },
  },
}

const t = (second: number) => new Date(Date.UTC(2026, 0, 1, 9, 0, second)).toISOString()

export const START = Date.UTC(2026, 0, 1, 9, 0, 0)

const rows: object[] = [
  { ts: t(0), event: 'dispatch', agent: 'root', child: 'refiner', round: 1 },
  { ts: t(1), event: 'subagent_start', agent: 'refiner', agent_id: 'L1' },
  { ts: t(2), event: 'subagent_start', agent: 'reader', agent_id: 'x1' },
  { ts: t(3), event: 'subagent_stop', agent: 'reader', agent_id: 'x1' },
  { ts: t(4), event: 'leader_result', agent: 'refiner', agent_id: 'L1', status: 'approved', executors: [] },
  { ts: t(5), event: 'dispatch', agent: 'root', child: 'refiner', round: 2 },
  { ts: t(6), event: 'subagent_start', agent: 'refiner', agent_id: 'L2' },
  { ts: t(7), event: 'subagent_start', agent: 'reader', agent_id: 'x2' },
  { ts: t(8), event: 'subagent_stop', agent: 'reader', agent_id: 'x2' },
  { ts: t(9), event: 'subagent_start', agent: 'planner', agent_id: 'x3' },
  { ts: t(10), event: 'subagent_stop', agent: 'planner', agent_id: 'x3' },
  { ts: t(11), event: 'subagent_start', agent: 'planner', agent_id: 'x4' },
  { ts: t(12), event: 'subagent_stop', agent: 'planner', agent_id: 'x4' },
  { ts: t(13), event: 'subagent_start', agent: 'planner', agent_id: 'x5' },
  { ts: t(14), event: 'subagent_stop', agent: 'planner', agent_id: 'x5' },
  { ts: t(15), event: 'subagent_stop', agent: 'planner', agent_id: 'x5' },
  { ts: t(16), event: 'subagent_stop', agent: 'planner', agent_id: 'x5' },
  { ts: t(17), event: 'subagent_start', agent: 'writer', agent_id: 'x6' },
  { ts: t(18), event: 'subagent_stop', agent: 'writer', agent_id: 'x6' },
  {
    ts: t(19),
    event: 'leader_result',
    agent: 'refiner',
    agent_id: 'L2',
    status: 'approved',
    executors: [
      { name: 'reader', state: 'ran', reason: null, round: 2 },
      { name: 'mapper', state: 'skipped', reason: 'no code to map', round: 2 },
      { name: 'planner', state: 'ran', reason: null, round: 2 },
      { name: 'writer', state: 'ran', reason: null, round: 2 },
    ],
  },
  { ts: t(20), event: 'subagent_stop', agent: 'refiner', agent_id: 'L2' },
  { ts: t(21), event: 'subagent_stop', agent: 'refiner', agent_id: 'L2' },
  { ts: t(22), event: 'dispatch', agent: 'root', child: 'gate', round: 2 },
  { ts: t(23), event: 'subagent_start', agent: 'gate', agent_id: 'L3' },
  { ts: t(24), event: 'subagent_start', agent: 'judge-a', agent_id: 'x7' },
  { ts: t(24), event: 'subagent_start', agent: 'judge-b', agent_id: 'x8' },
  { ts: t(25), event: 'subagent_stop', agent: 'judge-a', agent_id: 'x7' },
  { ts: t(26), event: 'subagent_stop', agent: 'judge-b', agent_id: 'x8' },
  { ts: t(27), event: 'leader_result', agent: 'gate', agent_id: 'L3', status: 'rejected', executors: [] },
  { ts: t(30), event: 'dispatch', agent: 'root', child: 'checker', round: 1 },
  { ts: t(31), event: 'subagent_start', agent: 'checker', agent_id: 'L4' },
  { ts: t(32), event: 'subagent_start', agent: 'runner', agent_id: 'x9' },
  { ts: t(32), event: 'subagent_start', agent: 'prober', agent_id: 'x10' },
  { ts: t(40), event: 'subagent_stop', agent: 'runner', agent_id: 'x9' },
  { ts: t(41), event: 'user_prompt', kind: 'correction', stage: 'checker', prompt: 'ignored' },
]

export const EVENTS = rows.map(row => JSON.stringify(row)).join('\n') + '\n'

export const FILES: Record<string, string> = {
  [`${ROOT}/runs/.active`]: `${TASK}\n`,
  [`${ROOT}/harness/flow.json`]: JSON.stringify(FLOW),
  [`${ROOT}/runs/${TASK}/state.json`]: JSON.stringify(STATE),
  [`${ROOT}/runs/${TASK}/events.jsonl`]: EVENTS,
}
