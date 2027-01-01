import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const hooksDir = path.join(repoRoot, 'hooks', 'adapters');
const flow = JSON.parse(fs.readFileSync(path.join(repoRoot, 'harness', 'flow.json'), 'utf8'));
const TASK = 'PROJ-1';

function fixture({ active = true, state = {} } = {}) {
  const org = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'builder-hooks-')));
  const builder = path.join(org, 'builder');
  fs.mkdirSync(path.join(builder, 'harness'), { recursive: true });
  fs.mkdirSync(path.join(builder, '.git', 'worktrees', 'wt'), { recursive: true });
  fs.mkdirSync(path.join(builder, 'runs', TASK), { recursive: true });
  fs.copyFileSync(path.join(repoRoot, 'harness', 'flow.json'), path.join(builder, 'harness', 'flow.json'));
  fs.mkdirSync(path.join(org, 'repo-front', '.git'), { recursive: true });
  fs.mkdirSync(path.join(org, 'wt'), { recursive: true });
  fs.writeFileSync(path.join(org, 'wt', '.git'), `gitdir: ${path.join(builder, '.git', 'worktrees', 'wt')}\n`);
  fs.writeFileSync(path.join(builder, '.git', 'worktrees', 'wt', 'HEAD'), 'ref: refs/heads/improve-x\n');
  fs.writeFileSync(path.join(builder, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  if (active) fs.writeFileSync(path.join(builder, 'runs', '.active'), `${TASK}\n`);
  const env = { ...process.env, BUILDER_ROOT: builder, CLAUDE_PROJECT_DIR: builder };
  const ctx = { org, builder, env, front: path.join(org, 'repo-front'), wt: path.join(org, 'wt') };
  if (active) writeState(ctx, state);
  return ctx;
}

function writeState(ctx, patch) {
  const file = path.join(ctx.builder, 'runs', TASK, 'state.json');
  let current = {};
  try {
    current = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    current = {};
  }
  fs.writeFileSync(file, JSON.stringify({ task: TASK, stages: {}, repos: {}, deviations: [], leader_blocks: {}, ...current, ...patch }));
}

function readState(ctx) {
  return JSON.parse(fs.readFileSync(path.join(ctx.builder, 'runs', TASK, 'state.json'), 'utf8'));
}

function events(ctx) {
  try {
    return fs.readFileSync(path.join(ctx.builder, 'runs', TASK, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}

function hook(ctx, name, payload) {
  const res = spawnSync('node', [path.join(hooksDir, 'claude.mjs'), name], { input: JSON.stringify(payload), env: ctx.env, encoding: 'utf8' });
  let json = null;
  try {
    json = res.stdout.trim() ? JSON.parse(res.stdout) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, stderr: res.stderr };
}

const denied = (res) => res.json?.hookSpecificOutput?.permissionDecision === 'deny';
const blocked = (res) => res.json?.decision === 'block';

const approved = (...names) => Object.fromEntries(names.map((n) => [n, { verdict: 'approved', rounds: 1, rejections: 0, last_reason: null }]));
const PLAN = ['task-splitter', 'feature-refiner', 'plan-analyzer'];

const agentCall = (caller, child) => ({
  hook_event_name: 'PreToolUse',
  tool_name: 'Agent',
  tool_input: { subagent_type: child, prompt: 'go' },
  ...(caller === 'root' ? {} : { agent_type: caller, agent_id: 'a1' })
});

const bash = (ctx, caller, command, cwd) => ({
  hook_event_name: 'PreToolUse',
  tool_name: 'Bash',
  tool_input: { command },
  cwd: cwd || ctx.front,
  ...(caller === 'root' ? {} : { agent_type: caller, agent_id: 'a1' })
});

const edit = (ctx, caller, file, extra = {}) => ({
  hook_event_name: 'PreToolUse',
  tool_name: 'Write',
  tool_input: { file_path: file, content: 'x', ...extra },
  cwd: ctx.builder,
  ...(caller === 'root' ? {} : { agent_type: caller, agent_id: 'a1' })
});

function resultText(leader, overrides = {}) {
  const base = {
    stage: leader,
    repo: null,
    status: 'approved',
    deliverable: 'done',
    evidence: ['ok'],
    reason: null,
    user_question: null,
    return_to: null,
    executors: flow.leaders[leader].executors.map((name) => ({ name, state: 'ran' }))
  };
  return `Summary\n\n\`\`\`builder-result\n${JSON.stringify({ ...base, ...overrides })}\n\`\`\`\n`;
}

const stop = (leader, text, agentId = 'a1') => ({ hook_event_name: 'SubagentStop', agent_type: leader, agent_id: agentId, last_assistant_message: text, stop_hook_active: false });

test('graph: calls outside flow.json are denied for every caller kind', () => {
  const ctx = fixture({ state: { plan_approved: true, stages: approved(...PLAN) } });
  assert.ok(denied(hook(ctx, 'enforce-graph', agentCall('root', 'task-analyzer'))));
  assert.ok(denied(hook(ctx, 'enforce-graph', agentCall('root', 'general-purpose'))));
  assert.ok(denied(hook(ctx, 'enforce-graph', agentCall('feature-refiner', 'reviewer'))));
  assert.ok(denied(hook(ctx, 'enforce-graph', agentCall('reviewer', 'task-analyzer'))));
  assert.ok(denied(hook(ctx, 'enforce-graph', agentCall('coder', 'tester'))));
  assert.ok(denied(hook(ctx, 'enforce-graph', agentCall('harness-improver', 'engineer'))));
  assert.ok(denied(hook(ctx, 'enforce-graph', { hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: {} })));
  assert.ok(!denied(hook(ctx, 'enforce-graph', agentCall('reviewer', 'tests-validator'))));
});

test('graph: allowlist applies even with no active run, gates do not', () => {
  const ctx = fixture({ active: false });
  assert.ok(denied(hook(ctx, 'enforce-graph', agentCall('feature-refiner', 'reviewer'))));
  assert.ok(!denied(hook(ctx, 'enforce-graph', agentCall('root', 'tester'))));
});

test('graph: root dispatch needs every previous stage approved and plan_approved for engineer', () => {
  const ctx = fixture({ state: { stages: approved(...PLAN) } });
  assert.ok(denied(hook(ctx, 'enforce-graph', agentCall('root', 'engineer'))));
  assert.ok(denied(hook(ctx, 'enforce-graph', agentCall('root', 'reviewer'))));
  writeState(ctx, { plan_approved: true });
  assert.ok(!denied(hook(ctx, 'enforce-graph', agentCall('root', 'engineer'))));
  assert.equal(readState(ctx).stage, 'engineer');
  assert.ok(denied(hook(ctx, 'enforce-graph', agentCall('root', 'reviewer'))));
  assert.ok(denied(hook(ctx, 'enforce-graph', agentCall('root', 'harness-improver'))));
});

test('graph: re-dispatching engineer resets downstream verdicts', () => {
  const ctx = fixture({ state: { plan_approved: true, stages: approved(...PLAN, 'engineer', 'reviewer', 'security-auditor', 'tester') } });
  assert.ok(!denied(hook(ctx, 'enforce-graph', agentCall('root', 'engineer'))));
  const { stages } = readState(ctx);
  for (const name of ['reviewer', 'security-auditor', 'tester']) assert.equal(stages[name].verdict, null);
  assert.equal(stages['plan-analyzer'].verdict, 'approved');
  assert.ok(denied(hook(ctx, 'enforce-graph', agentCall('root', 'security-auditor'))));
});

test('graph: re-dispatching a planning stage revokes plan approval', () => {
  const ctx = fixture({ state: { plan_approved: true, stages: approved(...PLAN) } });
  assert.ok(!denied(hook(ctx, 'enforce-graph', agentCall('root', 'feature-refiner'))));
  assert.equal(readState(ctx).plan_approved, false);
});

test('graph: per-repo engineer stage is approved only when every repo is approved', () => {
  const ctx = fixture({
    state: {
      plan_approved: true,
      repos: { a: {}, b: {} },
      stages: { ...approved(...PLAN), engineer: { verdict: 'approved', rounds: 1, rejections: 0, by_repo: { a: 'approved' } } }
    }
  });
  assert.ok(denied(hook(ctx, 'enforce-graph', agentCall('root', 'reviewer'))));
  const state = readState(ctx);
  state.stages.engineer.by_repo.b = 'approved';
  writeState(ctx, state);
  assert.ok(!denied(hook(ctx, 'enforce-graph', agentCall('root', 'reviewer'))));
});

const rejectedBy = (leader, ids, returnTo = 'engineer') => resultText(leader, {
  status: 'rejected',
  reason: `${ids.join(', ')} fail`,
  return_to: returnTo,
  findings: ids.map((id) => ({ id, rule: `rule of ${id}` }))
});

const reject = (ctx, leader, ids, agentId, returnTo) => hook(ctx, 'enforce-leader-result', stop(leader, rejectedBy(leader, ids, returnTo), agentId));

test('limits: rejections with new findings each round never hold the rework or the gate', () => {
  const ctx = fixture({ state: { plan_approved: true, stages: approved(...PLAN, 'engineer') } });
  for (let i = 0; i < 4; i += 1) {
    assert.ok(!denied(hook(ctx, 'enforce-graph', agentCall('root', 'reviewer'))));
    assert.equal(reject(ctx, 'reviewer', [`F${i}`], `r${i}`).json, null);
    assert.ok(!denied(hook(ctx, 'enforce-graph', agentCall('root', 'engineer'))));
  }
  const entry = readState(ctx).stages.reviewer;
  assert.equal(entry.rejections, 4);
  assert.ok(!entry.stalled);
  assert.ok(!events(ctx).some((e) => e.event === 'user_prompt'));
});

test('limits: a finding back after two fix attempts stalls the stage and holds the rework, never the gate', () => {
  const ctx = fixture({ state: { plan_approved: true, stages: approved(...PLAN, 'engineer') } });
  reject(ctx, 'reviewer', ['F1', 'F2'], 'r0');
  reject(ctx, 'reviewer', ['F1'], 'r1');
  assert.ok(!readState(ctx).stages.reviewer.stalled);
  assert.ok(!denied(hook(ctx, 'enforce-graph', agentCall('root', 'engineer'))));
  reject(ctx, 'reviewer', ['F1', 'F3'], 'r2');
  const entry = readState(ctx).stages.reviewer;
  assert.equal(entry.stalled, true);
  const last = events(ctx).filter((e) => e.event === 'leader_result').pop();
  assert.deepEqual(last.stalled, ['F1']);
  assert.deepEqual(last.findings, [{ id: 'F1', attempts: 2 }, { id: 'F3', attempts: 0 }]);
  const refused = hook(ctx, 'enforce-graph', agentCall('root', 'engineer'));
  assert.ok(denied(refused));
  assert.match(JSON.stringify(refused.json), /F1/);
  assert.ok(!denied(hook(ctx, 'enforce-graph', agentCall('root', 'reviewer'))));
  hook(ctx, 'log-events', { hook_event_name: 'UserPromptSubmit', prompt: 'go on, ignore the lint rule' });
  assert.ok(!readState(ctx).stages.reviewer.stalled);
  assert.ok(!denied(hook(ctx, 'enforce-graph', agentCall('root', 'engineer'))));
  assert.equal(events(ctx).find((e) => e.event === 'user_prompt').kind, 'correction');
});

test('limits: a question dialog answer releases a stalled stage and clears awaiting_user', () => {
  const ctx = fixture({ state: { plan_approved: true, stages: approved(...PLAN, 'engineer') } });
  for (let i = 0; i < 3; i += 1) reject(ctx, 'reviewer', ['F1'], `r${i}`);
  assert.ok(denied(hook(ctx, 'enforce-graph', agentCall('root', 'engineer'))));
  writeState(ctx, { awaiting_user: true });
  hook(ctx, 'log-events', { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', tool_input: {}, tool_response: { answers: { Q1: 'One more round' } } });
  const state = readState(ctx);
  assert.equal(state.awaiting_user, false);
  assert.ok(!state.stages.reviewer.stalled);
  assert.equal(state.stages.reviewer.rejections, 0);
  assert.ok(!denied(hook(ctx, 'enforce-graph', agentCall('root', 'engineer'))));
  const answer = events(ctx).filter((e) => e.event === 'user_prompt').pop();
  assert.equal(answer.kind, 'question_answer');
  assert.match(answer.prompt, /Q1/);
  reject(ctx, 'reviewer', ['F1'], 'r3');
  assert.ok(denied(hook(ctx, 'enforce-graph', agentCall('root', 'engineer'))));
});

test('limits: the rejection ceiling holds the rework until the user enters', () => {
  const ctx = fixture({ state: { plan_approved: true, stages: approved(...PLAN, 'engineer') } });
  const ceiling = flow.limits.rejection_ceiling;
  for (let i = 0; i < ceiling - 1; i += 1) reject(ctx, 'reviewer', [`F${i}`], `r${i}`);
  assert.ok(!denied(hook(ctx, 'enforce-graph', agentCall('root', 'engineer'))));
  reject(ctx, 'reviewer', ['last'], 'rlast');
  assert.equal(readState(ctx).stages.reviewer.rejections, ceiling);
  assert.ok(denied(hook(ctx, 'enforce-graph', agentCall('root', 'engineer'))));
  assert.ok(!denied(hook(ctx, 'enforce-graph', agentCall('root', 'reviewer'))));
  hook(ctx, 'log-events', { hook_event_name: 'UserPromptSubmit', prompt: 'keep going' });
  assert.ok(!denied(hook(ctx, 'enforce-graph', agentCall('root', 'engineer'))));
});

test('limits: a plan analyzer round that approves with open points never holds the refinement', () => {
  const ctx = fixture({ state: { stages: approved('task-splitter', 'feature-refiner') } });
  reject(ctx, 'plan-analyzer', ['G1', 'G2'], 'p0', 'feature-refiner');
  reject(ctx, 'plan-analyzer', ['G1'], 'p1', 'feature-refiner');
  assert.ok(!denied(hook(ctx, 'enforce-graph', agentCall('root', 'feature-refiner'))));
  hook(ctx, 'enforce-leader-result', stop('plan-analyzer', resultText('plan-analyzer', { deliverable: 'open point: G1' }), 'p2'));
  const entry = readState(ctx).stages['plan-analyzer'];
  assert.equal(entry.verdict, 'approved');
  assert.equal(entry.rejections, 0);
  assert.deepEqual(entry.finding_rounds, {});
  assert.ok(!denied(hook(ctx, 'enforce-graph', agentCall('root', 'feature-refiner'))));
});

test('limits: a gate rejection without findings is refused', () => {
  const ctx = fixture({ state: { plan_approved: true, stages: approved(...PLAN, 'engineer') } });
  const res = hook(ctx, 'enforce-leader-result', stop('reviewer', resultText('reviewer', { status: 'rejected', reason: 'CA1 fails', return_to: 'engineer' })));
  assert.ok(blocked(res));
  assert.match(res.json.reason, /findings/);
  const repeated = rejectedBy('reviewer', ['F1']).replace('"findings":[', '"findings":[{"id":"F1","rule":"again"},');
  assert.match(hook(ctx, 'enforce-leader-result', stop('reviewer', repeated)).json.reason, /repeats the id/);
});

test('leader result: valid blocks record the verdict, approval clears the counts', () => {
  const ctx = fixture({ state: { stages: { ...approved(...PLAN, 'engineer'), reviewer: { verdict: 'rejected', rounds: 2, rejections: 2, stalled: true, finding_rounds: { F1: 3 } } } } });
  const res = hook(ctx, 'enforce-leader-result', stop('reviewer', resultText('reviewer')));
  assert.equal(res.json, null);
  const entry = readState(ctx).stages.reviewer;
  assert.equal(entry.verdict, 'approved');
  assert.equal(entry.rejections, 0);
  assert.equal(entry.stalled, false);
  assert.deepEqual(entry.finding_rounds, {});
});

test('leader result: a leader dispatched again before it answered changes no verdict', () => {
  const ctx = fixture({ state: { plan_approved: true, stages: approved(...PLAN, 'engineer') } });
  const dispatch = (id) => {
    assert.ok(!denied(hook(ctx, 'enforce-graph', agentCall('root', 'reviewer'))));
    hook(ctx, 'log-events', { hook_event_name: 'SubagentStart', agent_type: 'reviewer', agent_id: id });
  };
  dispatch('r1');
  dispatch('r2');
  assert.equal(readState(ctx).stages.reviewer.rounds, 1);
  hook(ctx, 'enforce-leader-result', stop('reviewer', resultText('reviewer', { status: 'blocked', reason: 'open case' }), 'r2'));
  assert.equal(hook(ctx, 'enforce-leader-result', stop('reviewer', resultText('reviewer'), 'r1')).json, null);
  assert.equal(readState(ctx).stages.reviewer.verdict, 'blocked');
  const results = path.join(ctx.builder, 'runs', TASK, 'results');
  assert.match(fs.readFileSync(path.join(results, 'reviewer-round-1.md'), 'utf8'), /"blocked"/);
  assert.match(fs.readFileSync(path.join(results, 'reviewer-superseded-r1.md'), 'utf8'), /"approved"/);
  dispatch('r3');
  assert.equal(readState(ctx).stages.reviewer.rounds, 2);
});

test('leader result: a gate whose earlier stage was dispatched again is superseded, a parallel engineer is not', () => {
  const ctx = fixture({ state: { plan_approved: true, stages: approved(...PLAN, 'engineer'), repos: { 'repo-front': {}, 'repo-back': {} } } });
  const start = (leader, id) => hook(ctx, 'log-events', { hook_event_name: 'SubagentStart', agent_type: leader, agent_id: id });
  const dispatch = (leader, id) => {
    hook(ctx, 'enforce-graph', agentCall('root', leader));
    start(leader, id);
  };
  writeState(ctx, { stages: { ...approved(...PLAN), engineer: { verdict: 'approved', rounds: 1, rejections: 0, by_repo: { 'repo-front': 'approved', 'repo-back': 'approved' } } } });
  dispatch('reviewer', 'r1');
  dispatch('engineer', 'e1');
  dispatch('engineer', 'e2');
  hook(ctx, 'enforce-leader-result', stop('reviewer', resultText('reviewer'), 'r1'));
  assert.equal(readState(ctx).stages.reviewer.verdict, null);
  hook(ctx, 'enforce-leader-result', stop('engineer', resultText('engineer', { repo: 'repo-front' }), 'e1'));
  assert.equal(readState(ctx).stages.engineer.by_repo['repo-front'], 'approved');
});

test('leader result: repeated stops of one finished leader record its result once', () => {
  const ctx = fixture({ state: { plan_approved: true, stages: approved(...PLAN, 'engineer') } });
  const rejection = rejectedBy('reviewer', ['F1']);
  for (let i = 0; i < 4; i += 1) assert.equal(hook(ctx, 'enforce-leader-result', stop('reviewer', rejection, 'r1')).json, null);
  const once = readState(ctx).stages.reviewer;
  assert.equal(once.rejections, 1);
  assert.deepEqual(once.finding_rounds, { F1: 1 });
  hook(ctx, 'enforce-leader-result', stop('reviewer', resultText('reviewer'), 'r2'));
  hook(ctx, 'enforce-leader-result', stop('reviewer', rejection, 'r1'));
  const entry = readState(ctx).stages.reviewer;
  assert.equal(entry.verdict, 'approved');
  assert.equal(entry.rejections, 0);
  assert.equal(events(ctx).filter((e) => e.event === 'leader_result').length, 2);
});

test('leader result: the recorded event carries the validated executors list', () => {
  const ctx = fixture({ state: { plan_approved: true, stages: approved(...PLAN, 'engineer') } });
  const names = flow.leaders.reviewer.executors;
  const executors = names.map((name, i) => (i === 0 ? { name, state: 'skipped', reason: 'no tests changed', round: 2 } : { name, state: 'ran', round: 2 }));
  hook(ctx, 'enforce-leader-result', stop('reviewer', resultText('reviewer', { executors })));
  const recorded = events(ctx).find((e) => e.event === 'leader_result');
  assert.equal(recorded.executors.length, names.length);
  assert.deepEqual(recorded.executors[0], { name: names[0], state: 'skipped', reason: 'no tests changed', round: 2 });
  assert.deepEqual(recorded.executors[1], { name: names[1], state: 'ran', reason: null, round: 2 });
});

test('leader result: missing executors list is blocked, third failure is converted to blocked', () => {
  const ctx = fixture();
  const bad = resultText('plan-analyzer', { executors: [{ name: 'context-validator', state: 'ran' }] });
  const first = hook(ctx, 'enforce-leader-result', stop('plan-analyzer', bad));
  assert.ok(blocked(first));
  assert.match(first.json.reason, /ambiguity-hunter/);
  assert.ok(blocked(hook(ctx, 'enforce-leader-result', stop('plan-analyzer', bad))));
  const third = hook(ctx, 'enforce-leader-result', stop('plan-analyzer', bad));
  assert.equal(third.json, null);
  const state = readState(ctx);
  assert.equal(state.stages['plan-analyzer'].verdict, 'blocked');
  assert.equal(state.deviations.length, 1);
  assert.equal(state.deviations[0].type, 'leader_result_converted_to_blocked');
  assert.equal(state.leader_blocks['plan-analyzer'], 0);
});

test('leader result: a stop while its executors run waits without spending an attempt', () => {
  const ctx = fixture();
  const start = (agent, id) => hook(ctx, 'log-events', { hook_event_name: 'SubagentStart', agent_type: agent, agent_id: id });
  const end = (agent, id) => hook(ctx, 'log-events', { hook_event_name: 'SubagentStop', agent_type: agent, agent_id: id });
  start('context-validator', 'old');
  start('plan-analyzer', 'a1');
  start('context-validator', 'v1');
  start('ambiguity-hunter', 'v2');
  end('ambiguity-hunter', 'v2');
  for (let i = 0; i < 4; i += 1) {
    const res = hook(ctx, 'enforce-leader-result', stop('plan-analyzer', i % 2 ? rejectedBy('plan-analyzer', ['G1'], 'feature-refiner') : 'waiting'));
    assert.ok(blocked(res));
    assert.match(res.json.reason, /still running: context-validator/);
  }
  const state = readState(ctx);
  assert.equal(state.leader_blocks['plan-analyzer'] ?? 0, 0);
  assert.equal(state.stages['plan-analyzer'], undefined);
  end('context-validator', 'v1');
  assert.ok(blocked(hook(ctx, 'enforce-leader-result', stop('plan-analyzer', 'waiting'))));
  assert.equal(readState(ctx).leader_blocks['plan-analyzer'], 1);
  assert.equal(hook(ctx, 'enforce-leader-result', stop('plan-analyzer', resultText('plan-analyzer'))).json, null);
  assert.equal(readState(ctx).stages['plan-analyzer'].verdict, 'approved');
});

test('leader result: each invalid shape is blocked', () => {
  const cases = {
    'no block': 'I am done.',
    'bad json': '```builder-result\n{nope\n```',
    'bad status': resultText('reviewer', { status: 'maybe' }),
    'rejected without reason': resultText('reviewer', { status: 'rejected', reason: '', return_to: 'engineer' }),
    'rejected without return_to': resultText('reviewer', { status: 'rejected', reason: 'x', return_to: null }),
    'blocked without reason': resultText('reviewer', { status: 'blocked', reason: null }),
    'no evidence': resultText('reviewer', { evidence: [] }),
    'skipped without reason': resultText('reviewer', { executors: flow.leaders.reviewer.executors.map((name) => ({ name, state: 'skipped' })) }),
    'wrong stage': resultText('reviewer', { stage: 'tester' }),
    'return_to outside returns_to': resultText('reviewer', { status: 'rejected', reason: 'x', return_to: 'tester' }),
    'question as plain text': resultText('reviewer', { status: 'blocked', reason: 'x', user_question: 'which one?' }),
    'question without id': resultText('reviewer', { status: 'blocked', reason: 'x', user_question: [{ question: 'which one?' }] })
  };
  for (const [label, text] of Object.entries(cases)) {
    const ctx = fixture();
    assert.ok(blocked(hook(ctx, 'enforce-leader-result', stop('reviewer', text))), label);
  }
});

test('leader result: structured questions pass and per-repo results must name a registered repo', () => {
  const ctx = fixture();
  const question = [{ id: 'Q1', question: 'Which API?', options: ['v1', 'v2'], suggestion: 'v2', source: 'gap-analyzer' }];
  assert.ok(!blocked(hook(ctx, 'enforce-leader-result', stop('reviewer', resultText('reviewer', { status: 'blocked', reason: 'needs the user', user_question: question })))));
  const multi = fixture({ state: { repos: { 'repo-front': { worktree: '' }, 'repo-back': { worktree: '' } } } });
  assert.ok(blocked(hook(multi, 'enforce-leader-result', stop('engineer', resultText('engineer', { repo: 'front' })))));
  assert.ok(!blocked(hook(multi, 'enforce-leader-result', stop('engineer', resultText('engineer', { repo: 'repo-front' })))));
});

test('leader result: last block wins, executors and no-run runs are ignored', () => {
  const ctx = fixture();
  const text = `${resultText('reviewer', { status: 'maybe' })}\n${resultText('reviewer')}`;
  assert.equal(hook(ctx, 'enforce-leader-result', stop('reviewer', text)).json, null);
  assert.equal(hook(ctx, 'enforce-leader-result', stop('coder', 'no block here')).json, null);
  const idle = fixture({ active: false });
  assert.equal(hook(idle, 'enforce-leader-result', stop('reviewer', 'no block')).json, null);
});

test('leader result: report delivered through SubagentHandback is found in the transcript', () => {
  const ctx = fixture();
  const transcript = path.join(ctx.org, 'agent.jsonl');
  const entry = { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'SubagentHandback', input: { message: resultText('reviewer') } }] } };
  fs.writeFileSync(transcript, `${JSON.stringify(entry)}\n`);
  const res = hook(ctx, 'enforce-leader-result', { ...stop('reviewer', 'handed back'), agent_transcript_path: transcript });
  assert.equal(res.json, null);
  assert.equal(readState(ctx).stages.reviewer.verdict, 'approved');
});

test('leader result: the full hand-back is saved in the run under the leader and its round', () => {
  const ctx = fixture({ state: { plan_approved: true, stages: { ...approved(...PLAN, 'engineer'), reviewer: { verdict: null, rounds: 2, rejections: 0 } } } });
  const transcript = path.join(ctx.org, 'agent.jsonl');
  const text = `## Verdict\n\nFull report.\n\n${resultText('reviewer')}`;
  const entry = { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'SubagentHandback', input: { message: text } }] } };
  fs.writeFileSync(transcript, `${JSON.stringify(entry)}\n`);
  hook(ctx, 'enforce-leader-result', { ...stop('reviewer', 'handed back'), agent_transcript_path: transcript });
  const file = path.join(ctx.builder, 'runs', TASK, 'results', 'reviewer-round-2.md');
  assert.equal(fs.readFileSync(file, 'utf8'), text.trimEnd() + '\n');
  assert.equal(events(ctx).find((e) => e.event === 'leader_result').saved, path.join('results', 'reviewer-round-2.md'));
});

test('git: commit before tester approval is denied, allowed after', () => {
  const ctx = fixture({ state: { plan_approved: true, stages: approved(...PLAN, 'engineer', 'reviewer', 'security-auditor') } });
  const commit = bash(ctx, 'committer', 'git commit -m "feat: add endpoint"');
  assert.ok(denied(hook(ctx, 'enforce-git', commit)));
  writeState(ctx, { stages: approved(...PLAN, 'engineer', 'reviewer', 'security-auditor', 'tester') });
  assert.ok(!denied(hook(ctx, 'enforce-git', commit)));
  assert.ok(!denied(hook(ctx, 'enforce-git', bash(ctx, 'conflict-resolver', 'git pull --no-rebase origin main'))));
  assert.ok(denied(hook(ctx, 'enforce-git', bash(ctx, 'conflict-resolver', 'git pull origin main'))));
});

test('git: product pushes never target the target branch or a protected branch', () => {
  const ctx = fixture({ state: { plan_approved: true, stages: approved(...PLAN, 'engineer', 'reviewer', 'security-auditor', 'tester'), repos: { 'repo-front': { worktree: '', target: 'release' } } } });
  const push = (command) => denied(hook(ctx, 'enforce-git', bash(ctx, 'pr-opener', command)));
  assert.ok(push('git push origin HEAD:main'));
  assert.ok(push('git push origin feat/x:release'));
  assert.ok(!push('git push -u origin feat/PROJ-1-x'));
});

test('git: commit requires plan_approved and an allowed actor', () => {
  const ctx = fixture({ state: { plan_approved: false, stages: approved(...PLAN, 'tester') } });
  assert.ok(denied(hook(ctx, 'enforce-git', bash(ctx, 'committer', 'git commit -m "x"'))));
  writeState(ctx, { plan_approved: true });
  assert.ok(denied(hook(ctx, 'enforce-git', bash(ctx, 'coder', 'git commit -m "x"'))));
  assert.ok(denied(hook(ctx, 'enforce-git', bash(ctx, 'root', 'git push origin feature'))));
  assert.ok(!denied(hook(ctx, 'enforce-git', bash(ctx, 'committer', 'git push -u origin feature'))));
});

test('git: pull requests must be draft and never merged or marked ready', () => {
  const ctx = fixture({ state: { plan_approved: true, stages: approved(...PLAN, 'tester') } });
  const check = (command) => denied(hook(ctx, 'enforce-git', bash(ctx, 'pr-opener', command)));
  assert.ok(check('gh pr create --title "x" --body "y"'));
  assert.ok(!check('gh pr create --draft --title "x" --body "y"'));
  assert.ok(check('glab mr create --title x'));
  assert.ok(!check('glab mr create --draft --title x'));
  assert.ok(check('az repos pr create --title x'));
  assert.ok(check('az repos pr create --draft false --title x'));
  assert.ok(!check('az repos pr create --draft true --title x'));
  assert.ok(check('gh pr merge 12 --squash'));
  assert.ok(check('gh pr ready 12'));
  assert.ok(check('glab mr merge 12'));
  assert.ok(check('glab mr update 12 --ready'));
  assert.ok(check('az repos pr update --id 12 --status completed'));
  assert.ok(check('az repos pr update --id 12 --draft false'));
  assert.ok(check('gh api -X PUT repos/o/r/pulls/12/merge'));
});

test('git: rebase and force push are denied for everyone, with or without a run', () => {
  const forbidden = [
    'git rebase main',
    'git rebase -i HEAD~3',
    'git pull --rebase origin main',
    'git -c pull.rebase=true pull',
    'git push --force origin x',
    'git push -f origin x',
    'git push origin +x',
    'git push --force-with-lease',
    'git push -fu origin x',
    'cd /tmp && git -C repo rebase main',
    'bash -c "git push --force"',
    'echo $(git rebase main)'
  ];
  for (const active of [true, false]) {
    const ctx = fixture({ active, state: { plan_approved: true, stages: approved(...PLAN, 'tester') } });
    for (const command of forbidden) {
      for (const caller of ['root', 'committer']) {
        assert.ok(denied(hook(ctx, 'enforce-git', bash(ctx, caller, command))), `${caller} ${command} active=${active}`);
      }
    }
  }
});

test('git: staging specs and mentioning the harness are denied, normal commands pass', () => {
  const ctx = fixture({ active: false });
  const check = (command) => denied(hook(ctx, 'enforce-git', bash(ctx, 'root', command)));
  assert.ok(check('git add specs/PROJ-1.md'));
  assert.ok(check('git add -f specs'));
  assert.ok(check('git -C repo add -A -- specs/PROJ-1/evidence'));
  assert.ok(!check('git add src/app.ts'));
  assert.ok(check('git commit -m "feat: x" -m "Co-Authored-By: Claude <noreply@anthropic.com>"'));
  assert.ok(check('git commit -m "chore: ran through the harness"'));
  assert.ok(check('gh pr create --draft --body "Generated with Claude Code"'));
  assert.ok(check('git commit -F - <<EOF\nfix: thing\n\nCo-Authored-By: Claude Opus\nEOF'));
  assert.ok(!check('git commit -m "fix: validate input"'));
  assert.ok(!check('git add src/harness/runner.ts .claude/settings.json'));
  assert.ok(!check('git commit -m "feat(ai): call the claude api for summaries"'));
  assert.ok(!check('git commit -m "test: add a test harness for payments"'));
  assert.ok(!check('git add api/specs/openapi.yaml'));
  assert.ok(!check('git status'));
  assert.ok(!check('npm test'));
  const file = path.join(ctx.front, 'msg.txt');
  fs.writeFileSync(file, 'feat: x\n\nbuilt by the harness');
  assert.ok(check(`git commit -F ${file}`));
});

test('git: heredoc bodies that merely contain git text do not trigger the always-forbidden rules', () => {
  const ctx = fixture({ active: false });
  const command = "cat > notes.md <<'EOF'\nnever run git rebase main or $(git push --force)\nEOF";
  assert.ok(!denied(hook(ctx, 'enforce-git', bash(ctx, 'root', command))));
});

test('git: the mention check reads only heredocs fed to the git or provider command', () => {
  const ctx = fixture({ active: false });
  const check = (command) => denied(hook(ctx, 'enforce-git', bash(ctx, 'root', command)));
  assert.ok(!check("python3 - <<'EOF'\nprint('builder-result')\nEOF\ngh pr view 12 --json body"));
  assert.ok(check("gh pr create --draft --body-file - <<'EOF'\nmade by the harness\nEOF"));
  assert.ok(check("cat <<'EOF' | git commit -F -\nfix: x\n\nCo-Authored-By: Claude\nEOF"));
});

test('git: the writing executors change files only with Write and Edit', () => {
  const ctx = fixture();
  const tmp = fs.realpathSync(os.tmpdir());
  const check = (command, caller = 'coder') => denied(hook(ctx, 'enforce-git', bash(ctx, caller, command)));
  for (const caller of ['test-writer', 'coder', 'coder-simplifier', 'documenter']) {
    assert.ok(check("sed -i '' 's/a/b/' src/app.ts", caller), caller);
  }
  assert.ok(check('sed -i.bak -e s/a/b/ src/app.ts'));
  assert.ok(check('perl -pi -e s/a/b/ src/app.ts'));
  assert.ok(check('echo x > src/app.ts'));
  assert.ok(check('printf x >> README.md'));
  assert.ok(check("cat > src/new.ts <<'EOF'\nexport const a = 1;\nEOF"));
  assert.ok(check('echo x | tee src/app.ts'));
  assert.ok(check("python3 - <<'EOF'\np='src/app.ts'\ns=open(p).read()\nopen(p,'w').write(s)\nEOF"));
  assert.ok(check(`node -e "require('fs').writeFileSync('src/a.ts','x')"`));
  assert.ok(check(`bash -c "sed -i s/a/b/ src/app.ts"`));
  const script = path.join(tmp, `builder-hooks-script-${process.pid}.sh`);
  fs.writeFileSync(script, "sed -i '' s/a/b/ src/app.ts\n");
  assert.ok(check(`bash ${script}`));
  fs.rmSync(script);
  assert.ok(!check('npm test 2>&1 | tail -20'));
  assert.ok(!check('npx eslint src/app.ts > /dev/null 2>&1'));
  assert.ok(!check(`npm test > ${tmp}/out.txt 2>&1`));
  assert.ok(!check(`S=${tmp}; npm test > $S/out.log 2>&1`));
  assert.ok(check('S=src; echo x > $S/app.ts'));
  assert.ok(!check("sed -n '1,20p' src/app.ts"));
  assert.ok(!check("python3 - <<'EOF'\nprint(open('src/app.ts').read().count('x'))\nEOF"));
  assert.ok(!check('node -e "console.log(1 > 0)"'));
  assert.ok(!check('npx prettier --write src/app.ts'));
  assert.ok(!check('git mv src/a.ts src/b.ts'));
  assert.ok(!check('rm src/old.ts'));
  assert.ok(!check('echo x > src/app.ts', 'test-executor'));
  assert.ok(!check('echo x > src/app.ts', 'root'));
});

test('git: the builder repository refuses product and run details', () => {
  const ctx = fixture({ active: false });
  const product = path.join(ctx.org, 'acme-shop');
  fs.mkdirSync(path.join(product, '.git'), { recursive: true });
  fs.writeFileSync(path.join(product, '.git', 'config'), '[remote "origin"]\n\turl = git@github.com:acme-corp/acme-shop.git\n');
  fs.mkdirSync(path.join(ctx.builder, 'runs', 'shop-checkout'), { recursive: true });
  fs.writeFileSync(path.join(ctx.builder, 'runs', 'shop-checkout', 'state.json'), JSON.stringify({ task: 'shop-checkout', repos: { 'acme-shop': { checkout: product } }, slices: [{ id: '01-cart', run: 'shop-checkout.01-cart' }] }));
  fs.mkdirSync(path.join(ctx.builder, 'runs', 'web'), { recursive: true });
  fs.writeFileSync(path.join(ctx.builder, 'runs', 'web', 'state.json'), JSON.stringify({ task: 'web', repos: { web: {} } }));
  const check = (command, cwd = ctx.wt) => hook(ctx, 'enforce-git', bash(ctx, 'root', command, cwd)).json?.hookSpecificOutput?.permissionDecisionReason || null;
  assert.match(check('git commit -m "fix(hooks): handle the acme-shop case"'), /product or run detail.*acme-shop/);
  assert.match(check('gh pr create --draft --title "x" --body "seen in Shop-Checkout"'), /matched shop-checkout/);
  assert.match(check('gh pr edit 3 --body "see acme-corp/x#1"'), /matched acme-corp/);
  assert.match(check('git checkout -b improve/shop-checkout.01-cart'), /product or run detail/);
  assert.equal(check('git commit -m "fix(hooks): handle a late stop"'), null);
  assert.equal(check('gh pr create --draft --title "x" --body "a web of rules"'), null);
  assert.equal(check('git checkout -b improve/late-stop'), null);
  assert.equal(check('git commit -m "fix: acme-shop"', ctx.front), null);
});

test('git: provider reads and writes to a product repository run from the builder checkout', () => {
  const ctx = fixture({ active: false });
  fs.mkdirSync(path.join(ctx.builder, 'runs', 'shop-checkout'), { recursive: true });
  fs.writeFileSync(path.join(ctx.builder, 'runs', 'shop-checkout', 'state.json'), JSON.stringify({ task: 'shop-checkout', repos: { 'acme-shop': {} } }));
  const check = (command) => hook(ctx, 'enforce-git', bash(ctx, 'root', command, ctx.builder)).json?.hookSpecificOutput?.permissionDecisionReason || null;
  assert.equal(check(`gh api graphql -f query='{repository(owner:"acme-corp",name:"acme-shop"){pullRequest(number:3){isDraft}}}'`), null);
  assert.equal(check('gh api repos/acme-corp/acme-shop/pulls/3/comments --paginate'), null);
  assert.equal(check('gh pr view 3 -R acme-corp/acme-shop --json state'), null);
  assert.equal(check('gh api repos/acme-corp/acme-shop/pulls/3/comments/9/replies -f body="done in acme-shop"'), null);
  assert.match(check('gh api repos/acme-corp/acme-shop/pulls/3/comments/9/replies -f body="Co-authored-by: a bot"'), /must never be mentioned/);
  assert.match(check(`gh api graphql -f query='mutation{addComment(input:{body:"acme-shop"}){clientMutationId}}'`), /matched acme-shop/);
  assert.match(check('gh pr comment 4 --body "seen in acme-shop"'), /matched acme-shop/);
  assert.match(check('gh api repos/acme-corp/builder/issues/4/comments -f body="seen in acme-shop"'), /matched acme-shop/);
});

test('git: a commit in the builder repository refuses staged lines that name a product', () => {
  const ctx = fixture({ active: false });
  fs.mkdirSync(path.join(ctx.builder, 'runs', 'shop-checkout'), { recursive: true });
  fs.writeFileSync(path.join(ctx.builder, 'runs', 'shop-checkout', 'state.json'), JSON.stringify({ task: 'shop-checkout', repos: { 'acme-shop': {} } }));
  const repo = path.join(ctx.builder, 'harness-copy');
  spawnSync('git', ['init', '-q', repo]);
  fs.writeFileSync(path.join(repo, 'notes.md'), 'a generic rule\n');
  spawnSync('git', ['-C', repo, 'add', 'notes.md']);
  const check = () => denied(hook(ctx, 'enforce-git', bash(ctx, 'root', 'git commit -m "docs: add a note"', repo)));
  assert.ok(!check());
  fs.writeFileSync(path.join(repo, 'notes.md'), 'a generic rule\nlearned on acme-shop\n');
  spawnSync('git', ['-C', repo, 'add', 'notes.md']);
  assert.ok(check());
});

test('git: a commit that carries a copy of an evidence file is refused on any branch', () => {
  const ctx = fixture({ active: false });
  const repo = path.join(ctx.org, 'repo-web');
  spawnSync('git', ['init', '-q', repo]);
  fs.mkdirSync(path.join(repo, 'specs', 'PROJ-1', 'evidence'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'specs', 'PROJ-1', 'evidence', 'state-1.png'), 'png bytes of a screenshot');
  fs.mkdirSync(path.join(repo, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'docs', 'logo.png'), 'png bytes of a logo');
  spawnSync('git', ['-C', repo, 'add', 'docs/logo.png']);
  const check = () => denied(hook(ctx, 'enforce-git', bash(ctx, 'committer', 'git commit -m "docs: add the logo"', repo)));
  assert.ok(!check());
  spawnSync('git', ['-C', repo, 'checkout', '-q', '-b', 'side']);
  fs.copyFileSync(path.join(repo, 'specs', 'PROJ-1', 'evidence', 'state-1.png'), path.join(repo, 'docs', 'shot.png'));
  spawnSync('git', ['-C', repo, 'add', 'docs/shot.png']);
  assert.ok(check());
});

test('git: a command that stages and commits is refused where the staged files must be checked', () => {
  const ctx = fixture({ active: false });
  const repo = path.join(ctx.org, 'repo-web');
  spawnSync('git', ['init', '-q', repo]);
  const check = (command) => denied(hook(ctx, 'enforce-git', bash(ctx, 'committer', command, repo)));
  assert.ok(!check('git add docs && git commit -m "docs: add a shot"'));
  fs.mkdirSync(path.join(repo, 'specs', 'PROJ-1', 'evidence'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'specs', 'PROJ-1', 'evidence', 'state-1.png'), 'png');
  assert.ok(check('git add docs && git commit -m "docs: add a shot"'));
  assert.ok(check('git apply --cached part.patch; git commit -F message'));
  assert.ok(check('git commit -am "docs: add a shot"'));
  assert.ok(!check('git commit -m "docs: add a page" && git add docs'));
  assert.ok(!check('git commit --amend -m "docs: add a page"'));
});

test('git: variables assigned in the command are resolved', () => {
  const ctx = fixture({ state: { plan_approved: true, stages: approved(...PLAN, 'engineer', 'reviewer', 'security-auditor', 'tester') } });
  const check = (command) => denied(hook(ctx, 'enforce-git', bash(ctx, 'committer', command, ctx.builder)));
  assert.ok(!check(`W=${ctx.front}\ncd "$W"\ngit commit -m "feat: add endpoint"`));
  assert.ok(!check(`O=${ctx.org}; W=$O/repo-front; git -C "\${W}" commit -m "feat: add endpoint"`));
  assert.ok(check(`W=${ctx.builder}; cd "$W"; git commit -m "feat: add endpoint"`));
  const message = path.join(ctx.org, 'message');
  fs.writeFileSync(message, 'feat: add endpoint\n\nCo-authored-by: someone');
  assert.ok(check(`M=${ctx.org}; cd ${ctx.front} && git commit -F "$M/message"`));
});

test('git: no active run allows ordinary commits and pushes', () => {
  const ctx = fixture({ active: false });
  assert.ok(!denied(hook(ctx, 'enforce-git', bash(ctx, 'root', 'git commit -m "docs: tidy"'))));
  assert.ok(!denied(hook(ctx, 'enforce-git', bash(ctx, 'coder', 'git push origin feature'))));
});

test('git: builder repository is reserved to harness-improver, in a worktree, on its own branch', () => {
  const ctx = fixture({ state: { plan_approved: true, stages: approved(...PLAN, 'tester') } });
  const inBuilder = (caller, command, cwd) => denied(hook(ctx, 'enforce-git', bash(ctx, caller, command, cwd)));
  assert.ok(inBuilder('committer', 'git commit -m "x"', ctx.builder));
  assert.ok(inBuilder('root', 'git commit -m "x"', ctx.builder));
  assert.ok(inBuilder('harness-improver', 'git commit -m "x"', ctx.builder));
  assert.ok(!inBuilder('harness-improver', 'git commit -m "improve gates"', ctx.wt));
  assert.ok(!inBuilder('harness-improver', 'git push -u origin improve-x', ctx.wt));
  assert.ok(inBuilder('harness-improver', 'git push origin HEAD:main', ctx.wt));
  assert.ok(!inBuilder('harness-improver', 'gh pr create --title "x" --body "y"', ctx.wt));
  assert.ok(inBuilder('coder', 'git push origin improve-x', ctx.wt));
  fs.writeFileSync(path.join(ctx.builder, '.git', 'worktrees', 'wt', 'HEAD'), 'ref: refs/heads/main\n');
  assert.ok(inBuilder('harness-improver', 'git commit -m "x"', ctx.wt));
  assert.ok(inBuilder('harness-improver', 'git push', ctx.wt));
});

test('paths: root writes only under runs/, others never touch the builder', () => {
  const ctx = fixture();
  const call = (caller, file, extra) => denied(hook(ctx, 'enforce-paths', edit(ctx, caller, file, extra)));
  assert.ok(!call('root', path.join(ctx.builder, 'runs', TASK, 'log.md')));
  assert.ok(!call('root', path.join(ctx.builder, 'runs', '.active')));
  assert.ok(call('root', path.join(ctx.builder, '.claude', 'agents', 'root.md')));
  assert.ok(call('root', path.join(ctx.front, 'src', 'a.ts')));
  assert.ok(call('root', path.join(ctx.builder, 'runs', '..', 'harness', 'flow.json')));
  assert.ok(call('coder', path.join(ctx.builder, 'runs', TASK, 'plan.md')));
  assert.ok(call('documenter', path.join(ctx.builder, 'README.md')));
  assert.ok(!call('coder', path.join(ctx.front, 'src', 'a.ts')));
});

test('paths: plan-writer and comment-analyzer are limited to specs/', () => {
  const ctx = fixture();
  const call = (caller, file) => denied(hook(ctx, 'enforce-paths', edit(ctx, caller, file)));
  assert.ok(!call('plan-writer', path.join(ctx.front, 'specs', 'PROJ-1.md')));
  assert.ok(!call('plan-writer', path.join(ctx.front, '.git', 'info', 'exclude')));
  assert.ok(call('plan-writer', path.join(ctx.front, 'src', 'a.ts')));
  assert.ok(call('plan-writer', path.join(ctx.builder, 'specs', 'x.md')));
  assert.ok(!call('plan-writer', path.join(ctx.builder, 'runs', TASK, 'plan.md')));
  assert.ok(call('plan-writer', path.join(ctx.builder, 'runs', TASK, 'state.json')));
  assert.ok(call('plan-writer', path.join(ctx.front, 'src', 'specs', 'a.ts')));
  assert.ok(call('comment-analyzer', path.join(ctx.builder, 'runs', TASK, 'plan.md')));
  assert.ok(!call('comment-analyzer', path.join(ctx.front, 'specs', 'PROJ-1.md')));
  assert.ok(call('comment-analyzer', path.join(ctx.front, '.git', 'info', 'exclude')));
});

test('paths: harness-improver writes only in a builder worktree or its run files', () => {
  const ctx = fixture();
  const call = (file) => denied(hook(ctx, 'enforce-paths', edit(ctx, 'harness-improver', file)));
  assert.ok(!call(path.join(ctx.wt, '.claude', 'agents', 'root.md')));
  assert.ok(!call(path.join(ctx.builder, 'runs', TASK, 'report.md')));
  assert.ok(!call(path.join(ctx.builder, 'runs', TASK, 'improvement-evidence.md')));
  assert.ok(!call(path.join(ctx.builder, 'runs', TASK, 'adr-suggestions.md')));
  assert.ok(call(path.join(ctx.builder, 'runs', TASK, 'plan.md')));
  assert.ok(call(path.join(ctx.builder, '.claude', 'agents', 'root.md')));
  assert.ok(call(path.join(ctx.builder, 'runs', TASK, 'state.json')));
  assert.ok(call(path.join(ctx.front, 'src', 'a.ts')));
});

test('paths: root cannot forge verdicts in state.json', () => {
  const ctx = fixture({ state: { stages: approved('feature-refiner') } });
  const file = path.join(ctx.builder, 'runs', TASK, 'state.json');
  const current = readState(ctx);
  const call = (extra) => denied(hook(ctx, 'enforce-paths', edit(ctx, 'root', file, extra)));
  assert.ok(!call({ content: JSON.stringify({ ...current, plan_approved: true, awaiting_user: true }) }));
  assert.ok(call({ content: JSON.stringify({ ...current, stages: approved(...PLAN, 'engineer') }) }));
  assert.ok(!call({ content: undefined, old_string: '"plan_approved": false', new_string: '"plan_approved": true' }));
  assert.ok(call({ content: undefined, old_string: '"verdict": null', new_string: '"verdict": "approved"' }));
  const reordered = { ...current, stages: Object.fromEntries(Object.entries(current.stages).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).reverse())])) };
  assert.ok(!call({ content: JSON.stringify({ report_written: true, ...reordered }) }));
});

test('paths: no active run allows everything', () => {
  const ctx = fixture({ active: false });
  assert.ok(!denied(hook(ctx, 'enforce-paths', edit(ctx, 'root', path.join(ctx.builder, '.claude', 'agents', 'root.md')))));
});

test('stop: root cannot end an active run with missing stages, report or improver call', () => {
  const ctx = fixture({ state: { stages: approved(...PLAN) } });
  const res = hook(ctx, 'guard-root-stop', { hook_event_name: 'Stop', stop_hook_active: false });
  assert.ok(blocked(res));
  assert.match(res.json.reason, /engineer/);
  assert.match(res.json.reason, /report\.md/);
  assert.match(res.json.reason, /harness-improver/);
});

test('stop: a second stop attempt is let through and logged', () => {
  const ctx = fixture({ state: { stages: approved(...PLAN) } });
  assert.equal(hook(ctx, 'guard-root-stop', { hook_event_name: 'Stop', stop_hook_active: true }).json, null);
  assert.ok(events(ctx).some((e) => e.event === 'stop_forced'));
});

test('log: an answer while awaiting the user clears awaiting_user and is not a correction', () => {
  const ctx = fixture({ state: { awaiting_user: true } });
  hook(ctx, 'log-events', { hook_event_name: 'UserPromptSubmit', prompt: 'logged in' });
  assert.equal(readState(ctx).awaiting_user, false);
  assert.equal(events(ctx).find((e) => e.event === 'user_prompt').kind, 'user_answer');
  hook(ctx, 'log-events', { hook_event_name: 'UserPromptSubmit', prompt: 'use the other endpoint' });
  assert.equal(events(ctx).filter((e) => e.event === 'user_prompt')[1].kind, 'correction');
});

test('log: hand-backs and task notifications are neither answers nor corrections', () => {
  const ctx = fixture({ state: { awaiting_user: true, stages: { reviewer: { verdict: 'rejected', rounds: 3, rejections: 3, stalled: true } } } });
  hook(ctx, 'log-events', { hook_event_name: 'UserPromptSubmit', prompt: '<task-notification>\n<task-id>b1</task-id>' });
  hook(ctx, 'log-events', { hook_event_name: 'UserPromptSubmit', prompt: '<agent-message from="a1">\n[Subagent hand-back] done' });
  const state = readState(ctx);
  assert.equal(state.awaiting_user, true);
  assert.equal(state.stages.reviewer.rejections, 3);
  assert.equal(state.stages.reviewer.stalled, true);
  assert.deepEqual(events(ctx).map((e) => e.event), ['notification', 'notification']);
});

test('resume: an invalid runs/.active is reported', () => {
  const ctx = fixture({ active: false });
  fs.writeFileSync(path.join(ctx.builder, 'runs', '.active'), 'https://jira/browse/PROJ-1\n');
  const res = hook(ctx, 'resume-context', { hook_event_name: 'SessionStart', source: 'startup' });
  assert.match(JSON.stringify(res.json), /not a valid task ID/);
});

test('stop: awaiting_user releases the root', () => {
  const ctx = fixture({ state: { awaiting_user: true } });
  assert.equal(hook(ctx, 'guard-root-stop', { hook_event_name: 'Stop' }).json, null);
});

test('stop: finished run needs the report on disk and the improver call', () => {
  const ctx = fixture({ state: { stages: approved(...flow.pipeline), report_written: true, harness_improver_called: true } });
  assert.ok(blocked(hook(ctx, 'guard-root-stop', { hook_event_name: 'Stop' })));
  fs.writeFileSync(path.join(ctx.builder, 'runs', TASK, 'report.md'), '# report');
  assert.equal(hook(ctx, 'guard-root-stop', { hook_event_name: 'Stop' }).json, null);
});

test('stop: a blocked flow still requires the report and the improver call', () => {
  const stages = { ...approved('task-splitter', 'feature-refiner'), 'plan-analyzer': { verdict: 'blocked' } };
  const ctx = fixture({ state: { stages } });
  const res = hook(ctx, 'guard-root-stop', { hook_event_name: 'Stop' });
  assert.ok(blocked(res));
  assert.doesNotMatch(res.json.reason, /stage/);
  fs.writeFileSync(path.join(ctx.builder, 'runs', TASK, 'report.md'), '# report');
  writeState(ctx, { report_written: true, harness_improver_called: true });
  assert.equal(hook(ctx, 'guard-root-stop', { hook_event_name: 'Stop' }).json, null);
});

test('stop: no active run and non-root callers are never blocked', () => {
  const idle = fixture({ active: false });
  assert.equal(hook(idle, 'guard-root-stop', { hook_event_name: 'Stop' }).json, null);
  const ctx = fixture();
  assert.equal(hook(ctx, 'guard-root-stop', { hook_event_name: 'Stop', agent_type: 'reviewer' }).json, null);
});

test('resume: injects the active run summary and asks about old runs', () => {
  const ctx = fixture({ state: { stage: 'reviewer', plan_approved: true, stages: approved(...PLAN, 'engineer') } });
  const resumed = hook(ctx, 'resume-context', { hook_event_name: 'SessionStart', source: 'resume' });
  const text = resumed.json.hookSpecificOutput.additionalContext;
  assert.equal(resumed.json.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(text, /Active run: PROJ-1/);
  assert.match(text, /engineer: verdict=approved/);
  assert.doesNotMatch(text, /continue run PROJ-1 or close/);
  const started = hook(ctx, 'resume-context', { hook_event_name: 'SessionStart', source: 'startup' });
  assert.match(started.json.hookSpecificOutput.additionalContext, /continue run PROJ-1 or close it/);
  const old = new Date(Date.now() - 3 * 24 * 3600 * 1000);
  fs.utimesSync(path.join(ctx.builder, 'runs', TASK, 'state.json'), old, old);
  const stale = hook(ctx, 'resume-context', { hook_event_name: 'SessionStart', source: 'compact' });
  assert.match(stale.json.hookSpecificOutput.additionalContext, /continue run PROJ-1 or close it/);
});

test('resume: no active run injects nothing', () => {
  const ctx = fixture({ active: false });
  assert.equal(hook(ctx, 'resume-context', { hook_event_name: 'SessionStart', source: 'startup' }).json, null);
});

test('log-events: records subagents, user corrections and provider commands', () => {
  const ctx = fixture({ state: { stage: 'engineer' } });
  hook(ctx, 'log-events', { hook_event_name: 'SubagentStart', agent_type: 'coder', agent_id: 'a1' });
  hook(ctx, 'log-events', { hook_event_name: 'SubagentStop', agent_type: 'coder', agent_id: 'a1' });
  hook(ctx, 'log-events', { hook_event_name: 'UserPromptSubmit', prompt: 'use the other endpoint' });
  hook(ctx, 'log-events', { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'gh pr create --draft' }, agent_type: 'pr-opener' });
  hook(ctx, 'log-events', { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } });
  const log = events(ctx);
  assert.deepEqual(log.map((e) => e.event), ['subagent_start', 'subagent_stop', 'user_prompt', 'bash_git']);
  assert.equal(log[0].agent, 'coder');
  assert.equal(log[2].stage, 'engineer');
  assert.equal(log[3].agent, 'pr-opener');
});

test('log-events: no active run writes nothing', () => {
  const ctx = fixture({ active: false });
  hook(ctx, 'log-events', { hook_event_name: 'UserPromptSubmit', prompt: 'hi' });
  assert.deepEqual(events(ctx), []);
});

const maint = (payload, session = 's-maint') => ({ ...payload, agent_type: 'builder-config', session_id: session });

test('maintenance: builder-config session bypasses graph, paths, stop and leader checks', () => {
  const ctx = fixture({ state: { stages: {} } });
  assert.ok(!denied(hook(ctx, 'enforce-graph', maint(agentCall('root', 'general-purpose')))));
  assert.ok(!denied(hook(ctx, 'enforce-paths', maint(edit(ctx, 'root', path.join(ctx.builder, '.claude', 'agents', 'root.md'))))));
  assert.ok(!blocked(hook(ctx, 'guard-root-stop', maint({ hook_event_name: 'Stop' }))));
  const sub = { ...agentCall('general-purpose', 'Explore'), agent_type: 'general-purpose', session_id: 's-maint' };
  assert.ok(!denied(hook(ctx, 'enforce-graph', sub)));
  const other = { ...agentCall('general-purpose', 'Explore'), agent_type: 'general-purpose', session_id: 's-flow' };
  assert.ok(denied(hook(ctx, 'enforce-graph', other)));
  assert.ok(!blocked(hook(ctx, 'enforce-leader-result', { ...stop('reviewer', 'no block'), session_id: 's-maint' })));
});

test('maintenance: always-forbidden git rules still apply, harness words are fine in the builder repo', () => {
  const ctx = fixture({ active: false });
  const call = (command, cwd) => denied(hook(ctx, 'enforce-git', maint(bash(ctx, 'root', command, cwd))));
  assert.ok(call('git rebase main', ctx.builder));
  assert.ok(call('git push --force origin x', ctx.builder));
  assert.ok(call('gh pr merge 3', ctx.builder));
  assert.ok(call('git commit -m "feat: x" -m "Co-Authored-By: someone"', ctx.builder));
  assert.ok(!call('git commit -m "feat(hooks): harden harness gates for claude --agent root"', ctx.builder));
  assert.ok(call('git commit -m "fix: tune the harness"', ctx.front));
});

test('builder as target: flow actors work on the registered builder worktree like a product repo', () => {
  const ctx = fixture({ state: { plan_approved: true, stages: approved(...PLAN, 'tester'), repos: {} } });
  const git = (caller, command, cwd) => denied(hook(ctx, 'enforce-git', bash(ctx, caller, command, cwd)));
  const write = (caller, file) => denied(hook(ctx, 'enforce-paths', edit(ctx, caller, file)));
  assert.ok(git('committer', 'git commit -m "feat: x"', ctx.wt));
  assert.ok(write('coder', path.join(ctx.wt, 'scripts', 'a.mjs')));
  writeState(ctx, { repos: { builder: { builder: true, worktree: ctx.wt, branch: 'improve-x', pr: null } } });
  assert.ok(!git('committer', 'git commit -m "feat: add harness gate"', ctx.wt));
  assert.ok(git('coder', 'git commit -m "feat: x"', ctx.wt));
  assert.ok(!write('coder', path.join(ctx.wt, 'scripts', 'a.mjs')));
  assert.ok(!write('plan-writer', path.join(ctx.wt, 'specs', 'PROJ-1.md')));
  assert.ok(write('coder', path.join(ctx.builder, 'scripts', 'a.mjs')));
  assert.ok(git('committer', 'git commit -m "feat: x"', ctx.builder));
  assert.ok(git('pr-opener', 'gh pr create --title x --body y', ctx.wt));
  assert.ok(!git('pr-opener', 'gh pr create --draft --title x --body y', ctx.wt));
});

test('fail-closed: a crashing guard hook blocks during an active run, not without one', () => {
  const ctx = fixture({ state: {} });
  fs.writeFileSync(path.join(ctx.builder, 'harness', 'flow.json'), '{broken');
  assert.ok(denied(hook(ctx, 'enforce-git', bash(ctx, 'committer', 'git status'))));
  assert.ok(denied(hook(ctx, 'enforce-graph', agentCall('root', 'feature-refiner'))));
  assert.ok(!denied(hook(ctx, 'enforce-paths', edit(ctx, 'coder', path.join(ctx.front, 'a.ts')))));
  fs.rmSync(path.join(ctx.builder, 'runs', '.active'));
  assert.ok(!denied(hook(ctx, 'enforce-git', bash(ctx, 'committer', 'git status'))));
});

function adapter(ctx, harness, guard, payload) {
  const res = spawnSync('node', [path.join(hooksDir, `${harness}.mjs`), guard], { input: JSON.stringify(payload), env: ctx.env, encoding: 'utf8' });
  return res.stdout.trim() ? JSON.parse(res.stdout) : null;
}

test('codex adapter: git gates and forbidden rules apply, unknown caller skips actor checks', () => {
  const ctx = fixture({ state: { plan_approved: true, stages: approved(...PLAN) } });
  const pre = (command) => adapter(ctx, 'codex', 'enforce-git', { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: ctx.front, session_id: 's' });
  assert.equal(pre('git rebase main')?.hookSpecificOutput?.permissionDecision, 'deny');
  assert.equal(pre('git commit -m "feat: x"')?.hookSpecificOutput?.permissionDecision, 'deny');
  writeState(ctx, { stages: approved(...PLAN, 'tester') });
  assert.equal(pre('git commit -m "feat: x"'), null);
});

test('codex adapter: apply_patch on the running builder checkout is denied, product repos pass', () => {
  const ctx = fixture({ state: {} });
  const patch = (file) => adapter(ctx, 'codex', 'enforce-paths', { hook_event_name: 'PreToolUse', tool_name: 'apply_patch', tool_input: { command: `*** Begin Patch\n*** Update File: ${file}\n@@\n-a\n+b\n*** End Patch` }, cwd: ctx.builder, session_id: 's' });
  assert.equal(patch(path.join(ctx.builder, 'agents', 'root.md'))?.hookSpecificOutput?.permissionDecision, 'deny');
  assert.equal(patch(path.join(ctx.front, 'src', 'a.ts')), null);
});

test('codex adapter: subagent stop validates the leader result block', () => {
  const ctx = fixture({ state: {} });
  const out = adapter(ctx, 'codex', 'enforce-leader-result', { hook_event_name: 'SubagentStop', agent_type: 'reviewer', agent_id: 'a', last_assistant_message: 'no block', stop_hook_active: false, session_id: 's' });
  assert.equal(out?.decision, 'block');
});

test('cursor adapter: shell, subagent and stop events translate to native responses', () => {
  const ctx = fixture({ state: {} });
  const shell = adapter(ctx, 'cursor', 'enforce-git', { hook_event_name: 'beforeShellExecution', command: 'git push --force origin x', cwd: ctx.front, conversation_id: 'c' });
  assert.equal(shell?.permission, 'deny');
  assert.equal(adapter(ctx, 'cursor', 'enforce-git', { hook_event_name: 'beforeShellExecution', command: 'git status', cwd: ctx.front })?.permission, 'allow');
  const spawn = adapter(ctx, 'cursor', 'enforce-graph', { hook_event_name: 'subagentStart', subagent_type: 'engineer', subagent_id: 'x', task: 'go', conversation_id: 'c' });
  assert.equal(spawn?.permission, 'deny');
  assert.equal(adapter(ctx, 'cursor', 'enforce-graph', { hook_event_name: 'subagentStart', subagent_type: 'not-in-flow', conversation_id: 'c' })?.permission, 'deny');
  assert.equal(adapter(ctx, 'cursor', 'enforce-graph', { hook_event_name: 'subagentStart', subagent_type: 'task-splitter', conversation_id: 'c' })?.permission, 'allow');
  const leader = adapter(ctx, 'cursor', 'enforce-leader-result', { hook_event_name: 'subagentStop', subagent_type: 'reviewer', status: 'completed', summary: 'no block', loop_count: 0 });
  assert.match(leader?.followup_message || '', /builder-result/);
  const stopped = adapter(ctx, 'cursor', 'guard-root-stop', { hook_event_name: 'stop', status: 'completed', loop_count: 0 });
  assert.match(stopped?.followup_message || '', /still active/);
});

test('codex adapter: patches to state.json are checked by content, moves and unparsed patches are covered', () => {
  const ctx = fixture({ state: {} });
  const patch = (body) => adapter(ctx, 'codex', 'enforce-paths', { hook_event_name: 'PreToolUse', tool_name: 'apply_patch', tool_input: { command: body }, cwd: ctx.builder, session_id: 's' });
  const state = path.join(ctx.builder, 'runs', TASK, 'state.json');
  assert.equal(patch(`*** Begin Patch\n*** Update File: ${state}\n@@\n-  "awaiting_user": false,\n+  "awaiting_user": true,\n*** End Patch`), null);
  assert.equal(patch(`*** Begin Patch\n*** Update File: ${state}\n@@\n-  "verdict": null\n+  "verdict": "approved"\n*** End Patch`)?.hookSpecificOutput?.permissionDecision, 'deny');
  assert.equal(patch(`*** Begin Patch\n*** Update File: ${path.join(ctx.front, 'a.ts')}\n*** Move to: ${path.join(ctx.builder, 'agents', 'x.md')}\n*** End Patch`)?.hookSpecificOutput?.permissionDecision, 'deny');
  assert.equal(patch('garbage without headers')?.hookSpecificOutput?.permissionDecision, 'deny');
});

test('cursor adapter: an aborted stop never starts a follow-up loop', () => {
  const ctx = fixture({ state: {} });
  assert.equal(adapter(ctx, 'cursor', 'guard-root-stop', { hook_event_name: 'stop', status: 'aborted', loop_count: 0 }), null);
});

function writeRun(ctx, run, state) {
  fs.mkdirSync(path.join(ctx.builder, 'runs', run), { recursive: true });
  fs.writeFileSync(path.join(ctx.builder, 'runs', run, 'state.json'), JSON.stringify({ task: run, stages: {}, repos: {}, deviations: [], leader_blocks: {}, ...state }));
}

function activate(ctx, run) {
  fs.writeFileSync(path.join(ctx.builder, 'runs', '.active'), `${run}\n`);
}

const SLICES = [{ id: '01-a', run: `${TASK}.01-a` }, { id: '02-b', run: `${TASK}.02-b` }];
const FINISHED = approved('feature-refiner', 'plan-analyzer', 'engineer', 'reviewer', 'security-auditor', 'tester', 'task-finisher');

function splitFixture() {
  const ctx = fixture({ state: { stages: approved('task-splitter'), slices: SLICES } });
  writeRun(ctx, SLICES[0].run, { parent: TASK, slice: '01-a' });
  writeRun(ctx, SLICES[1].run, { parent: TASK, slice: '02-b' });
  return ctx;
}

test('slices: a split parent run dispatches only the splitter, never the slice stages', () => {
  const ctx = splitFixture();
  assert.ok(denied(hook(ctx, 'enforce-graph', agentCall('root', 'feature-refiner'))));
  assert.ok(!denied(hook(ctx, 'enforce-graph', agentCall('root', 'task-splitter'))));
});

test('slices: the feature refiner needs the splitter approved first', () => {
  const ctx = fixture({ state: {} });
  assert.ok(denied(hook(ctx, 'enforce-graph', agentCall('root', 'feature-refiner'))));
  writeState(ctx, { stages: approved('task-splitter') });
  assert.ok(!denied(hook(ctx, 'enforce-graph', agentCall('root', 'feature-refiner'))));
});

test('slices: a slice run takes the splitter verdict from its parent and waits for the earlier slices', () => {
  const ctx = splitFixture();
  activate(ctx, SLICES[1].run);
  const early = hook(ctx, 'enforce-graph', agentCall('root', 'feature-refiner'));
  assert.ok(denied(early));
  assert.match(JSON.stringify(early.json), /01-a/);
  activate(ctx, SLICES[0].run);
  assert.ok(!denied(hook(ctx, 'enforce-graph', agentCall('root', 'feature-refiner'))));
  assert.ok(denied(hook(ctx, 'enforce-graph', agentCall('root', 'task-splitter'))));
  writeRun(ctx, SLICES[0].run, { parent: TASK, slice: '01-a', stages: FINISHED, report_written: true });
  activate(ctx, SLICES[1].run);
  assert.ok(!denied(hook(ctx, 'enforce-graph', agentCall('root', 'feature-refiner'))));
  writeRun(ctx, `${TASK}.03-c`, { parent: TASK, slice: '03-c' });
  activate(ctx, `${TASK}.03-c`);
  assert.ok(denied(hook(ctx, 'enforce-graph', agentCall('root', 'feature-refiner'))));
});

test('slices: a finished slice cannot stop the root while later slices or the parent close are pending', () => {
  const ctx = splitFixture();
  writeRun(ctx, SLICES[0].run, { parent: TASK, slice: '01-a', stages: FINISHED, report_written: true });
  fs.writeFileSync(path.join(ctx.builder, 'runs', SLICES[0].run, 'report.md'), '# slice');
  activate(ctx, SLICES[0].run);
  const pending = hook(ctx, 'guard-root-stop', { hook_event_name: 'Stop' });
  assert.ok(blocked(pending));
  assert.match(pending.json.reason, /02-b/);
  assert.doesNotMatch(pending.json.reason, /PROJ-1\.01-a\/report/);
  writeRun(ctx, SLICES[1].run, { parent: TASK, slice: '02-b', stages: FINISHED, report_written: true });
  const parentOpen = hook(ctx, 'guard-root-stop', { hook_event_name: 'Stop' });
  assert.match(parentOpen.json.reason, /harness-improver/);
  fs.writeFileSync(path.join(ctx.builder, 'runs', TASK, 'report.md'), '# task');
  writeState(ctx, { report_written: true, harness_improver_called: true });
  assert.equal(hook(ctx, 'guard-root-stop', { hook_event_name: 'Stop' }).json, null);
  activate(ctx, TASK);
  assert.equal(hook(ctx, 'guard-root-stop', { hook_event_name: 'Stop' }).json, null);
});

test('slices: a blocked slice ends the stack and the parent closes with its report and improver call', () => {
  const ctx = splitFixture();
  writeRun(ctx, SLICES[0].run, { parent: TASK, slice: '01-a', stages: { ...approved('feature-refiner'), 'plan-analyzer': { verdict: 'blocked' } }, report_written: true });
  const res = hook(ctx, 'guard-root-stop', { hook_event_name: 'Stop' });
  assert.ok(blocked(res));
  assert.doesNotMatch(res.json.reason, /02-b/);
  fs.writeFileSync(path.join(ctx.builder, 'runs', TASK, 'report.md'), '# task');
  writeState(ctx, { report_written: true, harness_improver_called: true });
  assert.equal(hook(ctx, 'guard-root-stop', { hook_event_name: 'Stop' }).json, null);
});

test('slices: resume shows the parent and the state of every slice', () => {
  const ctx = splitFixture();
  activate(ctx, SLICES[1].run);
  const text = hook(ctx, 'resume-context', { hook_event_name: 'SessionStart', source: 'resume' }).json.hookSpecificOutput.additionalContext;
  assert.match(text, /Slice 02-b of parent run PROJ-1/);
  assert.match(text, /01-a \(run PROJ-1\.01-a\): task-finisher=none/);
});

test('slices: a run that predates the splitter is a single delivery and reopens at any stage', () => {
  const ctx = fixture({ state: { stages: FINISHED, plan_approved: true, report_written: true } });
  assert.ok(!denied(hook(ctx, 'enforce-graph', agentCall('root', 'task-finisher'))));
  const fresh = fixture({ state: {} });
  assert.ok(denied(hook(fresh, 'enforce-graph', agentCall('root', 'feature-refiner'))));
});

test('slices: a returned slice left out of the parent slices dispatches no stage', () => {
  const ctx = splitFixture();
  writeRun(ctx, `${TASK}.01-old`, { parent: TASK, slice: '01-old', stages: approved('feature-refiner'), plan_approved: true });
  activate(ctx, `${TASK}.01-old`);
  for (const child of ['feature-refiner', 'plan-analyzer', 'engineer', 'task-finisher']) {
    const res = hook(ctx, 'enforce-graph', agentCall('root', child));
    assert.ok(denied(res));
    assert.match(JSON.stringify(res.json), /not listed in the slices/);
  }
});

test('slices: a late stop of an earlier slice leader is not recorded in the next slice', () => {
  const ctx = splitFixture();
  activate(ctx, SLICES[0].run);
  hook(ctx, 'enforce-leader-result', stop('task-finisher', resultText('task-finisher'), 'tf1'));
  activate(ctx, SLICES[1].run);
  assert.equal(hook(ctx, 'enforce-leader-result', stop('task-finisher', resultText('task-finisher'), 'tf1')).json, null);
  const next = JSON.parse(fs.readFileSync(path.join(ctx.builder, 'runs', SLICES[1].run, 'state.json'), 'utf8'));
  assert.equal(next.stages['task-finisher'], undefined);
  hook(ctx, 'enforce-leader-result', stop('task-finisher', resultText('task-finisher'), 'tf2'));
  const own = JSON.parse(fs.readFileSync(path.join(ctx.builder, 'runs', SLICES[1].run, 'state.json'), 'utf8'));
  assert.equal(own.stages['task-finisher'].verdict, 'approved');
});

test('slices: a slice run never calls the harness improver', () => {
  const ctx = splitFixture();
  writeRun(ctx, SLICES[0].run, { parent: TASK, slice: '01-a', stages: FINISHED, report_written: true });
  activate(ctx, SLICES[0].run);
  const res = hook(ctx, 'enforce-graph', agentCall('root', 'harness-improver'));
  assert.ok(denied(res));
  assert.match(JSON.stringify(res.json), /parent run PROJ-1/);
  activate(ctx, TASK);
  writeState(ctx, { report_written: true });
  assert.ok(!denied(hook(ctx, 'enforce-graph', agentCall('root', 'harness-improver'))));
});
