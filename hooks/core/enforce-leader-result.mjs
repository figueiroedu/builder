import { activeTask, appendEvent, blockStop, extractResult, isMaintenance, leaderResultText, loadFlow, loadState, resultRecorded, run, runningChildren, saveResult, saveState, stageOf } from './lib.mjs';
import { isSuperseded } from './superseded.mjs';

const STATUSES = ['approved', 'rejected', 'blocked'];

const text = (value) => typeof value === 'string' && value.trim().length > 0;

const isGate = (flow, leader) => (flow.leaders[leader].returns_to || []).length > 0;

function findingProblems(value) {
  if (!Array.isArray(value) || !value.length) return ['findings must list every blocking finding as {id, rule} when rejected'];
  const problems = [];
  const ids = new Set();
  value.forEach((item, i) => {
    if (!item || !text(item.id) || !text(item.rule)) problems.push(`findings[${i}] needs an id and a rule`);
    else if (ids.has(item.id)) problems.push(`findings[${i}] repeats the id "${item.id}"`);
    else ids.add(item.id);
  });
  return problems;
}

function questionProblems(value) {
  if (value === null || value === undefined) return ['user_question must list the questions for the user when blocked waiting for the user'];
  if (!Array.isArray(value) || !value.length) return ['user_question must be a non-empty list of {id, question, options, suggestion, source}'];
  const problems = [];
  value.forEach((item, i) => {
    if (!item || !text(item.id) || !text(item.question)) problems.push(`user_question[${i}] needs an id and a question`);
    if (item && item.options !== undefined && !Array.isArray(item.options)) problems.push(`user_question[${i}].options must be a list`);
  });
  return problems;
}

function validate(flow, leader, raw, state) {
  if (raw === null) return { problems: ['the final message has no builder-result block'] };
  let result;
  try {
    result = JSON.parse(raw);
  } catch {
    return { problems: ['the builder-result block is not valid JSON'] };
  }
  const problems = [];
  if (result.stage !== leader) problems.push(`stage must be "${leader}"`);
  if (!STATUSES.includes(result.status)) problems.push('status must be approved, rejected or blocked');
  if (!Array.isArray(result.evidence) || !result.evidence.some(text)) problems.push('evidence must list at least one entry');
  if (['rejected', 'blocked'].includes(result.status) && !text(result.reason)) {
    problems.push(`reason is required when status is ${result.status}`);
  }
  if (result.status === 'rejected') {
    const target = result.return_to;
    const allowed = flow.leaders[leader].returns_to || [];
    if (!text(target) || target === leader || !flow.leaders[target]) {
      problems.push('return_to must name the Leader to return to when rejected');
    } else if (allowed.length && !allowed.includes(target)) {
      problems.push(`return_to must be one of: ${allowed.join(', ')}`);
    }
    if (result.repos !== undefined && result.repos !== null && !Array.isArray(result.repos)) problems.push('repos must be a list of repository names');
    if (isGate(flow, leader)) problems.push(...findingProblems(result.findings));
  }
  if (result.status === 'blocked' && result.user_question !== null && result.user_question !== undefined) {
    problems.push(...questionProblems(result.user_question));
  }
  const registered = Object.keys(state.repos || {});
  if (flow.leaders[leader].per_repo && registered.length && !registered.includes(result.repo)) {
    problems.push(`repo must be one of the registered repositories: ${registered.join(', ')}`);
  }
  const listed = Array.isArray(result.executors) ? result.executors : null;
  if (!listed) {
    problems.push('executors must list every Executor of the stage as ran or skipped');
  } else {
    const expected = flow.leaders[leader].executors;
    for (const name of expected) {
      const entry = listed.find((item) => item?.name === name);
      if (!entry) problems.push(`executor "${name}" is missing from executors`);
      else if (!['ran', 'skipped'].includes(entry.state)) problems.push(`executor "${name}" must be ran or skipped`);
      else if (entry.state === 'skipped' && !text(entry.reason)) problems.push(`executor "${name}" is skipped without a reason`);
    }
    for (const item of listed) {
      if (!expected.includes(item?.name)) problems.push(`executor "${item?.name}" does not belong to ${leader}`);
    }
  }
  return { problems, result };
}

function record(flow, state, leader, result) {
  const entry = stageOf(state, leader);
  const config = flow.leaders[leader];
  entry.verdict = result.status;
  entry.last_reason = result.reason || null;
  entry.unanswered = false;
  if (config.per_repo && result.repo) {
    entry.by_repo = { ...(entry.by_repo || {}), [result.repo]: result.status };
  }
  if (!entry.rounds) entry.rounds = 1;
  if (!isGate(flow, leader)) return null;
  if (result.status === 'approved') {
    entry.rejections = 0;
    entry.stalled = false;
    entry.finding_rounds = {};
    return null;
  }
  if (result.status !== 'rejected') return null;
  const earlier = entry.finding_rounds || {};
  const findings = result.findings.map((item) => ({ id: item.id, attempts: earlier[item.id] || 0 }));
  const stuck = findings.filter((item) => item.attempts >= flow.limits.stall_attempts).map((item) => item.id);
  entry.finding_rounds = Object.fromEntries(findings.map((item) => [item.id, item.attempts + 1]));
  entry.rejections = (entry.rejections || 0) + 1;
  entry.returned_to = result.return_to;
  if (stuck.length) entry.stalled = true;
  return { findings, stalled: stuck };
}

run((input) => {
  const flow = loadFlow();
  const leader = input.agent_type;
  if (!flow.leaders[leader] || isMaintenance(input, flow)) return;
  const task = activeTask();
  if (!task) return;
  if (resultRecorded(task, input.agent_id)) return;
  if (isSuperseded(task, flow, leader, input.agent_id)) {
    const saved = saveResult(task, `${leader}-superseded-${input.agent_id}`, leaderResultText(input));
    appendEvent(task, { event: 'leader_result_superseded', agent: leader, agent_id: input.agent_id, saved });
    return;
  }
  const running = runningChildren(task, flow.leaders[leader].executors, input.agent_id);
  if (running.length) {
    appendEvent(task, { event: 'leader_waiting', agent: leader, running });
    blockStop(`Your Executors are still running: ${running.join(', ')}. Wait for their results, then end with the builder-result block built on them. This stop does not count as an attempt.`);
    return;
  }
  const state = loadState(task);
  const message = leaderResultText(input);
  const { problems, result } = validate(flow, leader, extractResult(message), state);

  if (!problems.length) {
    state.leader_blocks[leader] = 0;
    const outcome = record(flow, state, leader, result);
    saveState(task, state);
    const round = stageOf(state, leader).rounds;
    const saved = saveResult(task, [leader, result.repo, `round-${round}`].filter(Boolean).join('-'), message);
    const executors = result.executors.map(({ name, state: ran, reason, round: executorRound }) => ({ name, state: ran, reason: reason ?? null, round: executorRound ?? null }));
    appendEvent(task, { event: 'leader_result', agent: leader, agent_id: input.agent_id ?? null, status: result.status, repo: result.repo ?? null, saved, executors, ...(outcome || {}) });
    return;
  }

  const blocks = (state.leader_blocks[leader] || 0) + 1;
  const max = flow.limits.leader_result_max_blocks;
  if (blocks < max) {
    state.leader_blocks[leader] = blocks;
    saveState(task, state);
    appendEvent(task, { event: 'leader_result_blocked', agent: leader, attempt: blocks, problems });
    blockStop(`Invalid builder-result (attempt ${blocks} of ${max}). Fix and end again with a complete builder-result block: ${problems.join('; ')}.`);
    return;
  }

  const reason = `leader result invalid after ${blocks} attempts: ${problems.join('; ')}`;
  const entry = stageOf(state, leader);
  entry.verdict = 'blocked';
  entry.last_reason = reason;
  entry.unanswered = false;
  state.leader_blocks[leader] = 0;
  state.deviations.push({ at: new Date().toISOString(), stage: leader, type: 'leader_result_converted_to_blocked', detail: reason });
  saveState(task, state);
  appendEvent(task, { event: 'leader_result_converted', agent: leader, agent_id: input.agent_id ?? null, problems });
});
