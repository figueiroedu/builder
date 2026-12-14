import { UNKNOWN_CALLER, activeTask, appendEvent, callerOf, denyTool, isMaintenance, loadFlow, loadState, run, saveState, stageOf, verdictOf } from './lib.mjs';

function allowedChildren(flow, caller) {
  if (caller === flow.root.name) return flow.root.children;
  if (caller === UNKNOWN_CALLER) return [...flow.root.children, ...Object.values(flow.leaders).flatMap((leader) => leader.executors)];
  return flow.leaders[caller]?.executors || [];
}

function gateProblem(flow, state, child) {
  const index = flow.pipeline.indexOf(child);
  if (index >= 0) {
    for (const previous of flow.pipeline.slice(0, index)) {
      if (verdictOf(flow, state, previous) !== 'approved') {
        return `stage "${previous}" is not approved yet, so "${child}" cannot be dispatched`;
      }
    }
    const gateIndex = flow.pipeline.indexOf(flow.user_gate_after);
    if (index === gateIndex + 1 && !state.plan_approved) {
      return `the plan is not approved by the user yet, so "${child}" cannot be dispatched`;
    }
    for (const [stage, config] of Object.entries(flow.leaders)) {
      const entry = state.stages[stage];
      if (config.strike_limit && entry?.returned_to === child && entry.consecutive_rejections >= config.strike_limit) {
        return `stage "${stage}" rejected ${entry.consecutive_rejections} consecutive times; ask the user and wait for their answer before sending the work back to "${child}"`;
      }
    }
    return null;
  }
  if (child === 'harness-improver' && !state.report_written) {
    return 'report.md must be written before calling harness-improver';
  }
  return null;
}

function recordDispatch(flow, state, child) {
  const index = flow.pipeline.indexOf(child);
  if (index >= 0) {
    state.stage = child;
    stageOf(state, child).rounds += 1;
    for (const downstream of flow.pipeline.slice(index + 1)) {
      const entry = state.stages[downstream];
      if (entry) {
        entry.verdict = null;
        delete entry.by_repo;
      }
    }
    if (index <= flow.pipeline.indexOf(flow.user_gate_after)) state.plan_approved = false;
    state.report_written = false;
    state.harness_improver_called = false;
    return;
  }
  if (child === 'harness-improver') state.harness_improver_called = true;
}

run((input) => {
  const flow = loadFlow();
  if (isMaintenance(input, flow)) return;
  const caller = callerOf(input);
  const child = input.tool_input?.subagent_type;
  if (!allowedChildren(flow, caller).includes(child)) {
    denyTool(`"${caller}" is not allowed to dispatch "${child}". Allowed: ${allowedChildren(flow, caller).join(', ') || 'none'}.`);
    return;
  }
  const task = activeTask();
  if (!task) return;
  if (caller !== flow.root.name && !(caller === UNKNOWN_CALLER && (flow.pipeline.includes(child) || child === 'harness-improver'))) return;
  const state = loadState(task);
  const problem = gateProblem(flow, state, child);
  if (problem) {
    denyTool(problem);
    return;
  }
  recordDispatch(flow, state, child);
  saveState(task, state);
  appendEvent(task, { event: 'dispatch', agent: caller, child, round: state.stages[child]?.rounds ?? null });
}, { failClosed: true });
