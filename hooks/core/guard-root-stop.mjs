import fs from 'node:fs';
import path from 'node:path';
import { activeTask, appendEvent, blockStop, callerOf, isMaintenance, loadFlow, loadState, parentState, run, runDir, runningLeaders, sliceStates, verdictOf } from './lib.mjs';

function missingSlices(flow, state) {
  for (const slice of sliceStates(state)) {
    if (!slice.state.report_written) return [`slice "${slice.id}" (run ${slice.run}) is not finished`];
    if (verdictOf(flow, slice.state, 'task-finisher') !== 'approved') return [];
  }
  return [];
}

function missingWork(flow, state, task) {
  const missing = [];
  const stages = state.slices.length ? flow.pipeline.slice(0, flow.pipeline.indexOf(flow.slicing.leader) + 1) : flow.pipeline;
  for (const stage of stages) {
    const verdict = verdictOf(flow, state, stage);
    if (verdict === 'approved') continue;
    if (verdict === 'blocked') break;
    missing.push(`stage "${stage}" has no approved verdict`);
    break;
  }
  if (state.slices.length) missing.push(...missingSlices(flow, state));
  const reportOnDisk = fs.existsSync(path.join(runDir(task), 'report.md'));
  if (!state.report_written || !reportOnDisk) missing.push(`runs/${task}/report.md is not written`);
  if (!state.parent && !state.harness_improver_called) missing.push('harness-improver has not been called');
  if (state.parent && !missing.length) {
    const parent = parentState(state);
    if (parent) missing.push(...missingWork(flow, parent, state.parent).map((item) => `parent run ${state.parent}: ${item}`));
  }
  return missing;
}

run((input) => {
  if (callerOf(input) !== 'root' || isMaintenance(input)) return;
  const task = activeTask();
  if (!task) return;
  const state = loadState(task);
  if (state.awaiting_user) return;
  const flow = loadFlow();
  if (runningLeaders(task, flow).length) return;
  const missing = missingWork(flow, state, task);
  if (missing.length && input.stop_hook_active) {
    appendEvent(task, { event: 'stop_forced', missing });
    return;
  }
  if (missing.length) {
    blockStop(`Run ${task} is still active: ${missing.join('; ')}. Continue the flow, or set awaiting_user=true in state.json when the flow is paused for the user.`);
  }
});
