import path from 'node:path';
import { UNKNOWN_CALLER, activeTask, builderRoot, callerOf, classifyPath, denyTool, isBuilderTarget, isMaintenance, loadFlow, loadState, realResolve, repoIdentity, run } from './lib.mjs';

const EXCLUDE = /[\\/]\.git[\\/]info[\\/]exclude$/;
const PROTECTED_STATE_KEYS = ['"stages"', '"verdict"', 'rounds', 'rejections', 'stalled', 'finding_rounds', 'returned_to', 'by_repo', 'leader_blocks', 'harness_improver_called'];

function targetOf(input) {
  const toolInput = input.tool_input || {};
  const raw = toolInput.file_path || toolInput.notebook_path || toolInput.path;
  return raw ? path.resolve(input.cwd || process.cwd(), raw) : null;
}

function inRepoSpecs(abs) {
  const identity = repoIdentity(abs);
  if (!identity) return false;
  const top = identity.checkout || identity.root;
  return /^specs[\\/]./.test(path.relative(top, abs));
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  return value;
}

function insideRuns(abs) {
  return abs.startsWith(path.join(builderRoot(), 'runs') + path.sep);
}

function stateProblem(input, abs, task) {
  if (path.basename(abs) !== 'state.json' || !insideRuns(abs)) return null;
  const toolInput = input.tool_input || {};
  if (typeof toolInput.content === 'string') {
    let next;
    try {
      next = JSON.parse(toolInput.content);
    } catch {
      return 'state.json must stay valid JSON';
    }
    const current = loadState(task);
    const defaults = { stages: {}, leader_blocks: {}, harness_improver_called: false };
    const same = (key) => JSON.stringify(canonical(next[key] ?? defaults[key])) === JSON.stringify(canonical(current[key] ?? defaults[key]));
    if (!Object.keys(defaults).every(same)) {
      return 'verdicts, rounds and rejection counts in state.json are written only by hooks';
    }
    return null;
  }
  const touched = `${toolInput.old_string || ''}${toolInput.new_string || ''}`;
  if (PROTECTED_STATE_KEYS.some((key) => touched.includes(key))) {
    return 'verdicts, rounds and rejection counts in state.json are written only by hooks';
  }
  return null;
}

function problemFor(input, flow, task) {
  const caller = callerOf(input);
  const abs = targetOf(input);
  if (!abs) return null;
  const real = realResolve(abs);
  const { kind } = classifyPath(real);
  const state = loadState(task);
  const target = kind === 'builder-worktree' && isBuilderTarget(state, real);

  if (caller === UNKNOWN_CALLER) {
    if (insideRuns(real)) return stateProblem(input, real, task);
    if (kind === 'builder-main') return 'the running builder checkout cannot be edited during a run';
    return null;
  }
  if (caller === flow.root.name) {
    if (!insideRuns(real)) return `root may only write inside ${flow.paths.root.join(', ')}`;
    return stateProblem(input, real, task);
  }
  if (caller === 'plan-writer' || caller === 'comment-analyzer') {
    const allowsExclude = flow.paths[caller].includes('.git/info/exclude');
    const allowsPlan = flow.paths[caller].includes('runs/<task>/plan.md');
    if (allowsPlan && real === path.join(builderRoot(), 'runs', task, 'plan.md')) return null;
    if (kind !== 'other' && !target) return `${caller} cannot write inside the builder repository`;
    if (inRepoSpecs(real) || (allowsExclude && EXCLUDE.test(real))) return null;
    return `${caller} may only write ${flow.paths[caller].join(', ')}`;
  }
  if (caller === 'harness-improver') {
    if (kind === 'builder-worktree') return null;
    const runsDir = path.join(builderRoot(), 'runs');
    const runFiles = flow.paths[caller].filter((entry) => entry.startsWith('runs/*/')).map((entry) => entry.slice('runs/*/'.length));
    if (runFiles.includes(path.basename(real)) && path.dirname(path.dirname(real)) === runsDir) return null;
    return `harness-improver may only write in a separate builder worktree or ${runFiles.map((file) => `runs/<task>/${file}`).join(', ')}`;
  }
  if (kind !== 'other' && !target) return `${caller} cannot edit the builder repository`;
  return null;
}

run((input) => {
  const task = activeTask();
  if (!task) return;
  const flow = loadFlow();
  if (isMaintenance(input, flow)) return;
  const problem = problemFor(input, flow, task);
  if (problem) denyTool(problem);
});
