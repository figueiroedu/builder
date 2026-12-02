import fs from 'node:fs';
import path from 'node:path';
import { activeTask, appendEvent, blockStop, callerOf, isMaintenance, loadFlow, loadState, run, runDir, verdictOf } from './lib.mjs';

function missingWork(flow, state, task) {
  const missing = [];
  for (const stage of flow.pipeline) {
    const verdict = verdictOf(flow, state, stage);
    if (verdict === 'approved') continue;
    if (verdict === 'blocked') break;
    missing.push(`stage "${stage}" has no approved verdict`);
    break;
  }
  const reportOnDisk = fs.existsSync(path.join(runDir(task), 'report.md'));
  if (!state.report_written || !reportOnDisk) missing.push(`runs/${task}/report.md is not written`);
  if (!state.harness_improver_called) missing.push('harness-improver has not been called');
  return missing;
}

run((input) => {
  if (callerOf(input) !== 'root' || isMaintenance(input)) return;
  const task = activeTask();
  if (!task) return;
  const state = loadState(task);
  if (state.awaiting_user) return;
  const missing = missingWork(loadFlow(), state, task);
  if (missing.length && input.stop_hook_active) {
    appendEvent(task, { event: 'stop_forced', missing });
    return;
  }
  if (missing.length) {
    blockStop(`Run ${task} is still active: ${missing.join('; ')}. Continue the flow, or set awaiting_user=true in state.json when the flow is paused for the user.`);
  }
});
