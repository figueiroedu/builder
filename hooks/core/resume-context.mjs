import fs from 'node:fs';
import path from 'node:path';
import { activeLine, activeTask, addContext, appendEvent, loadFlow, loadState, parentState, run, runDir, sliceStates, verdictOf } from './lib.mjs';

const STALE_MS = 24 * 60 * 60 * 1000;

function ageMs(task) {
  try {
    return Date.now() - fs.statSync(path.join(runDir(task), 'state.json')).mtimeMs;
  } catch {
    return Infinity;
  }
}

run((input) => {
  const task = activeTask();
  if (!task) {
    const line = activeLine();
    if (line) addContext('SessionStart', `runs/.active contains "${line.slice(0, 80)}", which is not a valid task ID (letters, digits, dot, underscore, hyphen), so every flow gate is off. Rewrite runs/.active with the normalized task ID that names the runs/<ID>/ directory.`);
    return;
  }
  if (input.source !== 'compact') appendEvent(task, { event: 'session_start', source: input.source ?? null });
  const flow = loadFlow();
  const state = loadState(task);
  const lines = [
    `Active run: ${task}`,
    `Current stage: ${state.stage ?? 'none yet'}`,
    `Plan approved: ${state.plan_approved}`,
    `Awaiting user: ${state.awaiting_user}`,
    `Report written: ${state.report_written}; harness-improver called: ${state.harness_improver_called}`,
    `Repos: ${Object.keys(state.repos).join(', ') || 'none'}`,
    'Stages:'
  ];
  for (const stage of flow.pipeline) {
    const entry = state.stages[stage] || {};
    lines.push(`- ${stage}: verdict=${verdictOf(flow, state, stage) ?? 'none'} rounds=${entry.rounds ?? 0} rejections=${entry.rejections ?? 0}${entry.stalled ? ' stalled' : ''}${entry.last_reason ? ` last_reason=${entry.last_reason}` : ''}`);
  }
  if (state.parent) lines.push(`Slice ${state.slice ?? task} of parent run ${state.parent} (breakdown: runs/${state.parent}/breakdown.md)`);
  const slices = sliceStates(state.parent ? parentState(state) : state);
  if (slices.length) {
    lines.push('Slices:');
    for (const slice of slices) {
      lines.push(`- ${slice.id} (run ${slice.run}): task-finisher=${verdictOf(flow, slice.state, 'task-finisher') ?? 'none'} report_written=${slice.state.report_written}`);
    }
  }
  if (state.deviations.length) lines.push(`Deviations recorded: ${state.deviations.length}`);
  const old = input.source === 'startup' || ageMs(task) > STALE_MS;
  if (old) {
    lines.push(`This run comes from an earlier session. Before doing anything else, ask the user whether to continue run ${task} or close it.`);
  } else {
    lines.push(`Resume run ${task} from the current stage using runs/${task}/state.json and log.md.`);
  }
  addContext('SessionStart', lines.join('\n'));
});
