import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const BLOCK_RE = /```builder-result[^\S\n]*\n([\s\S]*?)```/g;

export function realResolve(p) {
  const abs = path.resolve(p);
  let head = abs;
  const tail = [];
  while (!fs.existsSync(head)) {
    const parent = path.dirname(head);
    if (parent === head) return abs;
    tail.unshift(path.basename(head));
    head = parent;
  }
  try {
    return path.join(fs.realpathSync(head), ...tail);
  } catch {
    return abs;
  }
}

export function builderRoot() {
  const raw = process.env.BUILDER_ROOT || path.resolve(here, '..', '..');
  return realResolve(raw);
}

export function readInput() {
  try {
    const raw = fs.readFileSync(0, 'utf8');
    return raw.trim() ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function loadFlow() {
  return JSON.parse(fs.readFileSync(path.join(builderRoot(), 'harness', 'flow.json'), 'utf8'));
}

export const UNKNOWN_CALLER = 'unknown';

export function callerOf(input) {
  if (input.caller_unknown) return UNKNOWN_CALLER;
  return input.agent_type || 'root';
}

let outcome = null;
let registered = null;

function maintenanceMarker(sessionId) {
  return path.join(builderRoot(), 'runs', '.maintenance', String(sessionId).replace(/[^A-Za-z0-9_-]/g, ''));
}

export function isMaintenance(input, flow = loadFlow()) {
  const agent = flow.maintenance?.agent;
  if (!agent) return false;
  if (input.agent_type === agent) {
    if (input.session_id) {
      try {
        fs.mkdirSync(path.dirname(maintenanceMarker(input.session_id)), { recursive: true });
        fs.writeFileSync(maintenanceMarker(input.session_id), `${new Date().toISOString()}\n`);
      } catch {
        return true;
      }
    }
    return true;
  }
  return Boolean(input.session_id) && fs.existsSync(maintenanceMarker(input.session_id));
}

export function patterns(list) {
  return (list || []).map((source) => new RegExp(source, 'iu'));
}

export function builderTargetWorktrees(state) {
  if (!state) return [];
  return Object.values(state.repos || {})
    .filter((repo) => repo?.builder === true && typeof repo.worktree === 'string' && repo.worktree)
    .map((repo) => realResolve(repo.worktree));
}

export function isBuilderTarget(state, abs) {
  const real = realResolve(abs);
  return builderTargetWorktrees(state).some((root) => real === root || real.startsWith(root + path.sep));
}

export function activeLine() {
  try {
    return fs.readFileSync(path.join(builderRoot(), 'runs', '.active'), 'utf8').split('\n')[0].trim();
  } catch {
    return '';
  }
}

export function activeTask() {
  const line = activeLine();
  return TASK_ID.test(line) ? line : null;
}

export function runDir(task) {
  return path.join(builderRoot(), 'runs', task);
}

function defaultState(task) {
  return {
    task,
    created_at: new Date().toISOString(),
    stage: null,
    plan_approved: false,
    awaiting_user: false,
    repos: {},
    stages: {},
    harness_improver_called: false,
    report_written: false,
    deviations: [],
    leader_blocks: {},
    slices: []
  };
}

export function loadState(task) {
  let parsed = {};
  try {
    parsed = JSON.parse(fs.readFileSync(path.join(runDir(task), 'state.json'), 'utf8'));
  } catch {
    parsed = {};
  }
  const state = { ...defaultState(task), ...parsed };
  state.stages = state.stages || {};
  state.repos = state.repos || {};
  state.deviations = state.deviations || [];
  state.leader_blocks = state.leader_blocks || {};
  state.slices = Array.isArray(state.slices) ? state.slices : [];
  return state;
}

export function saveState(task, state) {
  const dir = runDir(task);
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, 'state.json');
  const tmp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`);
  fs.renameSync(tmp, target);
}

export function stageOf(state, name) {
  if (!state.stages[name]) {
    state.stages[name] = { verdict: null, rounds: 0, rejections: 0, last_reason: null };
  }
  return state.stages[name];
}

export function parentState(state) {
  return TASK_ID.test(state?.parent || '') ? loadState(state.parent) : null;
}

export function sliceStates(state) {
  return (state?.slices || [])
    .filter((slice) => TASK_ID.test(slice?.run || ''))
    .map((slice) => ({ id: slice.id ?? slice.run, run: slice.run, state: loadState(slice.run) }));
}

function predatesSplitter(flow, state) {
  const later = flow.pipeline.slice(flow.pipeline.indexOf(flow.slicing.leader) + 1);
  return !state.parent && later.some((name) => state.stages[name]?.verdict);
}

export function verdictOf(flow, state, name) {
  const splitter = flow.slicing?.leader;
  const parent = name === splitter ? parentState(state) : null;
  if (parent) return parent.stages[name]?.verdict ?? null;
  const stage = state.stages[name];
  if (!stage && name === splitter && predatesSplitter(flow, state)) return 'approved';
  if (!stage) return null;
  if (!flow.leaders[name]?.per_repo) return stage.verdict ?? null;
  const repos = Object.keys(state.repos || {});
  if (!repos.length) return stage.verdict ?? null;
  if (stage.verdict === 'blocked') return 'blocked';
  const by = stage.by_repo || {};
  const verdicts = repos.map((repo) => by[repo] ?? null);
  if (verdicts.includes('blocked')) return 'blocked';
  if (verdicts.includes('rejected')) return 'rejected';
  if (verdicts.every((v) => v === 'approved')) return 'approved';
  return null;
}

export function appendEvent(task, event) {
  try {
    const dir = runDir(task);
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'events.jsonl'), `${JSON.stringify({ ts: new Date().toISOString(), ...event })}\n`);
  } catch {
    return;
  }
}

function familyRuns(task) {
  const state = loadState(task);
  const parent = TASK_ID.test(state.parent || '') ? state.parent : null;
  const top = parent ? loadState(parent) : state;
  const runs = [parent || task, ...(top.slices || []).map((slice) => slice?.run).filter((run) => TASK_ID.test(run || ''))];
  return [...new Set([task, ...runs])];
}

function recordedIn(task, agentId) {
  return readEvents(task).some((event) => event.agent_id === agentId && (event.event === 'leader_result' || event.event === 'leader_result_converted'));
}

export function saveResult(task, name, text) {
  try {
    const dir = path.join(runDir(task), 'results');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${name.replace(/[^A-Za-z0-9._-]/g, '-')}.md`);
    fs.writeFileSync(file, `${text.trimEnd()}\n`);
    return path.relative(runDir(task), file);
  } catch {
    return null;
  }
}

export function resultRecorded(task, agentId) {
  if (!agentId) return false;
  return familyRuns(task).some((run) => recordedIn(run, agentId));
}

function readEvents(task) {
  let lines;
  try {
    lines = fs.readFileSync(path.join(runDir(task), 'events.jsonl'), 'utf8').split('\n').filter(Boolean);
  } catch {
    return [];
  }
  return lines.flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
}

export function openChildren(task, names, ownerId) {
  const open = new Map();
  if (!ownerId) return open;
  let owned = false;
  for (const event of readEvents(task)) {
    if (!owned) {
      owned = event.event === 'subagent_start' && event.agent_id === ownerId;
      continue;
    }
    if (!event.agent_id || !names.includes(event.agent)) continue;
    if (event.event === 'subagent_start') open.set(event.agent_id, event.agent);
    if (event.event === 'subagent_stop') open.delete(event.agent_id);
  }
  return open;
}

export function runningChildren(task, names, ownerId) {
  return [...new Set(openChildren(task, names, ownerId).values())];
}

export function runningLeaders(task, flow) {
  const leaders = new Map();
  for (const event of readEvents(task)) {
    if (event.event === 'session_start') leaders.clear();
    if (!event.agent_id || !flow.leaders[event.agent]) continue;
    if (event.event === 'subagent_start' && !leaders.get(event.agent_id)?.done) leaders.set(event.agent_id, { name: event.agent, stops: 0, held: 0, done: false });
    const entry = leaders.get(event.agent_id);
    if (!entry) continue;
    if (event.event === 'subagent_stop') entry.stops += 1;
    if (event.event === 'leader_waiting' || event.event === 'leader_result_blocked') entry.held += 1;
    if (event.event === 'leader_result' || event.event === 'leader_result_converted') entry.done = true;
  }
  return [...new Set([...leaders.values()].filter((entry) => !entry.done && entry.stops <= entry.held).map((entry) => entry.name))];
}

export function denyTool(reason) {
  outcome = { decision: 'deny', reason };
}

export function blockStop(reason) {
  outcome = { decision: 'block', reason };
}

export function addContext(eventName, text) {
  outcome = { decision: 'allow', context: text, event: eventName };
}

export function extractResult(text) {
  if (typeof text !== 'string') return null;
  const matches = [...text.matchAll(BLOCK_RE)];
  return matches.length ? matches[matches.length - 1][1].trim() : null;
}

function handbackMessages(transcriptPath) {
  const out = [];
  try {
    const lines = fs.readFileSync(transcriptPath, 'utf8').split('\n').filter(Boolean);
    for (const line of lines) {
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      const content = entry?.message?.content;
      if (!Array.isArray(content)) continue;
      for (const part of content) {
        if (part?.type === 'tool_use' && part.name === 'SubagentHandback' && typeof part.input?.message === 'string') {
          out.push(part.input.message);
        }
        if (part?.type === 'text' && entry.type === 'assistant' && typeof part.text === 'string') {
          out.push(part.text);
        }
      }
    }
  } catch {
    return [];
  }
  return out;
}

export function leaderResultText(input) {
  if (extractResult(input.last_assistant_message) !== null) return input.last_assistant_message;
  if (input.agent_transcript_path) {
    const candidates = handbackMessages(input.agent_transcript_path);
    for (let i = candidates.length - 1; i >= 0; i -= 1) {
      if (extractResult(candidates[i]) !== null) return candidates[i];
    }
  }
  return input.last_assistant_message || '';
}

export function repoIdentity(start) {
  let dir = realResolve(start);
  for (;;) {
    const gitPath = path.join(dir, '.git');
    let stat = null;
    try {
      stat = fs.statSync(gitPath);
    } catch {
      stat = null;
    }
    if (stat?.isDirectory()) return { root: dir, worktree: false, gitdir: gitPath };
    if (stat?.isFile()) {
      let gitdir = null;
      try {
        const match = fs.readFileSync(gitPath, 'utf8').match(/^gitdir:\s*(.+)$/m);
        gitdir = match ? path.resolve(dir, match[1].trim()) : null;
      } catch {
        gitdir = null;
      }
      const wt = gitdir ? gitdir.match(/^(.*)[\\/]\.git[\\/]worktrees[\\/][^\\/]+[\\/]?$/) : null;
      if (wt) return { root: realResolve(wt[1]), worktree: true, gitdir, checkout: dir };
      return { root: dir, worktree: false, gitdir };
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function remoteParts(dir) {
  const identity = dir ? repoIdentity(dir) : null;
  if (!identity) return [];
  try {
    const config = fs.readFileSync(path.join(identity.root, '.git', 'config'), 'utf8');
    return [...config.matchAll(/^\s*url\s*=\s*(\S+)/gm)].flatMap((match) => match[1].replace(/\.git$/, '').split(/[/:]/).filter(Boolean).slice(-2));
  } catch {
    return [];
  }
}

export function builderRepoNames() {
  const parts = remoteParts(builderRoot());
  return new Set([path.basename(builderRoot()), ...parts.filter((_, i) => i % 2 === 1)].map((term) => term.toLowerCase()));
}

export function productTerms() {
  const runs = path.join(builderRoot(), 'runs');
  let names;
  try {
    names = fs.readdirSync(runs);
  } catch {
    return [];
  }
  const terms = new Set();
  const add = (term) => {
    if (typeof term === 'string' && term) terms.add(term);
  };
  for (const name of names.filter((entry) => TASK_ID.test(entry))) {
    let state;
    try {
      state = JSON.parse(fs.readFileSync(path.join(runs, name, 'state.json'), 'utf8'));
    } catch {
      continue;
    }
    [name, state.task, state.parent].forEach(add);
    const slices = Array.isArray(state.slices) ? state.slices.filter(Boolean) : [];
    for (const slice of slices) [slice.id, slice.run].forEach(add);
    for (const repos of [state.repos, ...slices.map((slice) => slice.repos)]) {
      for (const [key, repo] of Object.entries(repos || {})) {
        add(key);
        remoteParts(repo?.checkout || repo?.worktree).forEach(add);
      }
    }
  }
  const own = new Set([path.basename(builderRoot()), ...remoteParts(builderRoot())].map((term) => term.toLowerCase()));
  return [...terms].filter((term) => term.length >= 4 && !own.has(term.toLowerCase()));
}

export function classifyPath(p) {
  const abs = realResolve(p);
  const root = builderRoot();
  const identity = repoIdentity(abs);
  if (identity?.worktree && identity.root === root) return { kind: 'builder-worktree', abs, identity };
  if (abs === root || abs.startsWith(root + path.sep)) return { kind: 'builder-main', abs, identity };
  if (identity?.root === root) return { kind: 'builder-main', abs, identity };
  return { kind: 'other', abs, identity };
}

export function currentBranch(dir) {
  const identity = repoIdentity(dir);
  if (!identity?.gitdir) return null;
  try {
    const head = fs.readFileSync(path.join(identity.gitdir, 'HEAD'), 'utf8').trim();
    const match = head.match(/^ref:\s*refs\/heads\/(.+)$/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

export function run(handler, options = {}) {
  registered = { handler, options };
}

export function execute(input) {
  outcome = null;
  if (!registered) return null;
  const { handler, options } = registered;
  try {
    handler(input);
  } catch (error) {
    const message = String(error?.message || error);
    process.stderr.write(`hook error: ${message}\n`);
    const task = activeTask();
    if (task) appendEvent(task, { event: 'hook_error', message, fail_closed: Boolean(options.failClosed) });
    let maintenance = false;
    try {
      maintenance = isMaintenance(input);
    } catch {
      maintenance = false;
    }
    outcome = options.failClosed && task && !maintenance
      ? { decision: 'deny', reason: `guard hook failed during an active run, so the action is blocked (fail-closed): ${message}` }
      : null;
  }
  return outcome;
}
