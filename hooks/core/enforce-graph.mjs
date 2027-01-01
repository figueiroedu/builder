import { UNKNOWN_CALLER, activeTask, appendEvent, callerOf, denyTool, isMaintenance, loadFlow, loadState, parentState, run, saveState, sliceStates, stageOf, verdictOf } from './lib.mjs';

function allowedChildren(flow, caller) {
  if (caller === flow.root.name) return flow.root.children;
  if (caller === UNKNOWN_CALLER) return [...flow.root.children, ...Object.values(flow.leaders).flatMap((leader) => leader.executors)];
  return flow.leaders[caller]?.executors || [];
}

function sliceProblem(flow, state, task, child) {
  const splitter = flow.slicing?.leader;
  if (!splitter) return null;
  const index = flow.pipeline.indexOf(child);
  if (state.parent) {
    if (child === splitter) return `run ${task} is a slice of ${state.parent}; re-slicing runs in the parent run, so activate ${state.parent} first`;
    const parent = parentState(state);
    const slices = sliceStates(parent);
    const position = slices.findIndex((slice) => slice.run === task);
    if (position < 0) return `run ${task} is not listed in the slices of ${state.parent}`;
    for (const earlier of slices.slice(0, position)) {
      if (verdictOf(flow, earlier.state, 'task-finisher') !== 'approved' || !earlier.state.report_written) {
        return `slice "${earlier.id}" (run ${earlier.run}) has no approved task-finisher and written report yet, so slice ${task} cannot start`;
      }
    }
    return null;
  }
  if (state.slices.length && index > flow.pipeline.indexOf(splitter)) {
    return `run ${task} is split into slices; "${child}" runs inside each slice run (runs/<task>${flow.slicing.separator}<slice>), never in the parent run`;
  }
  return null;
}

function gateProblem(flow, state, task, child) {
  const index = flow.pipeline.indexOf(child);
  if (index >= 0) {
    const sliced = sliceProblem(flow, state, task, child);
    if (sliced) return sliced;
    for (const previous of flow.pipeline.slice(0, index)) {
      if (verdictOf(flow, state, previous) !== 'approved') {
        return `stage "${previous}" is not approved yet, so "${child}" cannot be dispatched`;
      }
    }
    const gateIndex = flow.pipeline.indexOf(flow.user_gate_after);
    if (index === gateIndex + 1 && !state.plan_approved) {
      return `the plan is not approved by the user yet, so "${child}" cannot be dispatched`;
    }
    for (const [stage, entry] of Object.entries(state.stages)) {
      if (entry?.returned_to !== child) continue;
      if (entry.stalled) {
        const stuck = Object.entries(entry.finding_rounds || {}).filter(([, rounds]) => rounds > flow.limits.stall_attempts).map(([id]) => id);
        return `stage "${stage}" is stalled: ${stuck.join(', ') || 'a finding'} came back after ${flow.limits.stall_attempts} fix attempts; ask the user and wait for their answer before sending the work back to "${child}"`;
      }
      if ((entry.rejections || 0) >= flow.limits.rejection_ceiling) {
        return `stage "${stage}" rejected ${entry.rejections} times since the user last entered; ask the user and wait for their answer before sending the work back to "${child}"`;
      }
    }
    return null;
  }
  if (child === 'harness-improver' && state.parent) {
    return `run ${task} is a slice of ${state.parent}; the harness-improver is called once, from the parent run ${state.parent}, after every slice`;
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
    const stage = stageOf(state, child);
    if (!stage.unanswered || flow.leaders[child].per_repo) stage.rounds += 1;
    stage.unanswered = true;
    for (const downstream of flow.pipeline.slice(index + 1)) {
      const entry = state.stages[downstream];
      if (entry) {
        entry.verdict = null;
        entry.unanswered = false;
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
  const problem = gateProblem(flow, state, task, child);
  if (problem) {
    denyTool(problem);
    return;
  }
  recordDispatch(flow, state, child);
  saveState(task, state);
  appendEvent(task, { event: 'dispatch', agent: caller, child, round: state.stages[child]?.rounds ?? null });
}, { failClosed: true });
