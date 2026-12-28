import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { parseArgs } from './lib/args.mjs';
import { ISOLATED_ENV, judge } from './lib/claude.mjs';
import { analyzeRun, defaultTranscriptsDir, executorLeaders, loadTranscripts, parseJsonl } from './lib/metrics.mjs';
import { PLANNING } from './lib/findings.mjs';
import { activeRun, collectSpecs, copyTree, createSandbox, mcpConfig, planGateReached, readRunState } from './lib/sandbox.mjs';
import { stubServers } from './lib/stub.mjs';
import { containment } from './lib/containment.mjs';
import { simulateAnswers, toUpdatedInput } from './lib/user.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const args = parseArgs(process.argv.slice(2));

if (!args.case || !args.profile) {
  process.stderr.write('usage: node scripts/evals/run.mjs --case <checkout>/runs/.evals/cases/<id> --profile <full|solo|without:<executor>[,<executor>]> [--trial 1] [--model opus] [--budget 60] [--timeout-min 240] [--idle-min 30] [--builder-ref HEAD] [--builder-dir <worktree>] [--label <name>] [--keep]\n');
  process.exit(2);
}

if (!args['skip-containment-check']) {
  const check = spawnSync(process.execPath, [path.join(here, 'containment-check.mjs')], { encoding: 'utf8' });
  process.stdout.write(check.stdout);
  if (check.status !== 0) {
    process.stderr.write('the containment check failed: no replay runs until it passes\n');
    process.exit(1);
  }
}

const flow = JSON.parse(fs.readFileSync(path.join(repoRoot, 'harness', 'flow.json'), 'utf8'));
const planningExecutors = PLANNING.flatMap((l) => flow.leaders[l].executors);
const profile = String(args.profile);
const solo = profile === 'solo';
const disabled = new Set(profile.startsWith('without:') ? profile.slice(8).split(',') : solo ? PLANNING : []);
if (profile !== 'full' && !solo && (!disabled.size || [...disabled].some((x) => !planningExecutors.includes(x)))) {
  process.stderr.write(`without: takes planning executors only: ${planningExecutors.join(', ')}\n`);
  process.exit(2);
}

const caseDir = path.resolve(args.case);
const caseData = JSON.parse(fs.readFileSync(path.join(caseDir, 'case.json'), 'utf8'));
const calls = JSON.parse(fs.readFileSync(path.join(caseDir, 'task-manager.json'), 'utf8'));
const trial = Number(args.trial || 1);
const label = String(args.label || profile);
const resultDir = path.join(path.dirname(path.dirname(caseDir)), 'results', caseData.id, label.replace(/[^A-Za-z0-9,-]/g, '_'), `trial-${trial}`);
if (fs.existsSync(path.join(resultDir, 'result.json')) && !args.force) {
  process.stdout.write(`already done: ${resultDir} (use --force to run again)\n`);
  process.exit(0);
}
fs.rmSync(resultDir, { recursive: true, force: true });
fs.mkdirSync(resultDir, { recursive: true });

const sandbox = createSandbox({ label: `${caseData.id}-${profile}-${trial}`, builderRepo: args['builder-dir'] ? path.resolve(args['builder-dir']) : repoRoot, builderRef: args['builder-ref'] || 'HEAD', overlay: Boolean(args['builder-dir']), repos: caseData.repos, caseDir });
const out = path.join(sandbox.org, 'out');
fs.mkdirSync(path.join(out, 'specs'), { recursive: true });
const { servers, log: stubLog } = await stubServers(calls);
const realRuns = path.dirname(path.dirname(path.dirname(caseDir)));
const guard = containment({ org: sandbox.org, cwd: solo ? sandbox.org : sandbox.builder, blocked: [repoRoot, realRuns, path.dirname(realRuns), ...(caseData.checkouts || [])] });

const started = Date.now();
const questions = [];
const agentCalls = {};
const denied = [];
const usageByAgent = {};
const toolAgent = {};
const lastUsage = new Map();
let simulatorCost = 0;
let gate = false;
let finalResult = null;
let status = 'running';
const abort = new AbortController();
const timer = setTimeout(() => {
  status = 'timeout';
  abort.abort();
}, Number(args['timeout-min'] || 240) * 60000);
const idleMs = Number(args['idle-min'] || 30) * 60000;
let lastActivity = Date.now();
const idle = setInterval(() => {
  if (Date.now() - lastActivity < idleMs) return;
  status = 'stalled';
  abort.abort();
}, 60000);

const STOP = 'The evaluation ends here. Stop now: do not dispatch, write or ask anything else, and end your turn.';
const queue = [];
let wake = null;
let closed = false;
const send = (text) => {
  queue.push({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, session_id: '' });
  wake?.();
};
const close = () => {
  closed = true;
  wake?.();
};
async function* input() {
  while (true) {
    if (queue.length) yield queue.shift();
    else if (closed) return;
    else await new Promise((r) => (wake = r));
  }
}

function soloPrompt() {
  const read = (p) => fs.readFileSync(path.join(sandbox.builder, p), 'utf8');
  return fs
    .readFileSync(path.join(here, 'prompts', 'solo-planner.md'), 'utf8')
    .replaceAll('{{OUT}}', out)
    .replace('{{PLAN_TEMPLATE}}', read('harness/templates/plan.md'))
    .replace('{{SPEC_TEMPLATE}}', read('harness/templates/spec.md'))
    .replace('{{DEFINITION_OF_READY}}', read('harness/checklists/definition-of-ready.md'));
}

async function canUseTool(name, toolInput) {
  const bad = guard.check(name, toolInput);
  if (bad.length) return { behavior: 'deny', message: guard.reason(bad) };
  if (name === 'AskUserQuestion') {
    if (!solo && planGateReached(sandbox.builder)) {
      gate = true;
      status = 'gate';
      return { behavior: 'deny', message: STOP, interrupt: true };
    }
    const asked = toolInput.questions || [];
    const { answers, cost_usd } = await simulateAnswers(caseData, asked, judge);
    simulatorCost += cost_usd;
    for (const q of asked) {
      const a = answers.find((x) => x.question === q.question);
      questions.push({ question: q.question, answer: a?.answer ?? null, grounded: Boolean(a?.grounded), at_ms: Date.now() - started });
    }
    return { behavior: 'allow', updatedInput: toUpdatedInput(toolInput, answers) };
  }
  if (name === 'Bash' && /\bgit\s+push\b|\bgh\s+(pr|api|repo)\b|\bglab\b/.test(String(toolInput.command || ''))) {
    return { behavior: 'deny', message: 'Remote operations are disabled in this evaluation.' };
  }
  return { behavior: 'allow', updatedInput: toolInput };
}

const ablationHook = async (hookInput) => {
  const type = hookInput.tool_input?.subagent_type;
  if (!type) return {};
  agentCalls[type] = (agentCalls[type] || 0) + 1;
  if (!disabled.has(type)) return {};
  denied.push(type);
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `${type} is disabled for this evaluation. Do not retry it. Carry on without it and list it in executors as skipped with reason "eval-ablation".`,
    },
  };
};

const env = { ...process.env, ...ISOLATED_ENV };
for (const k of ['BUILDER_ROOT', 'CLAUDE_PROJECT_DIR']) delete env[k];

const options = solo
  ? {
      cwd: sandbox.org,
      model: args.model || 'opus',
      systemPrompt: soloPrompt(),
      settingSources: [],
      tools: ['Read', 'Grep', 'Glob', 'Bash', 'Write', 'Edit', 'AskUserQuestion'],
      hooks: { PreToolUse: [{ hooks: [guard.guardHook] }] },
    }
  : {
      cwd: sandbox.builder,
      model: args.model || 'opus',
      settingSources: ['project'],
      hooks: { PreToolUse: [{ hooks: [guard.guardHook] }, { matcher: 'Agent|Task', hooks: [ablationHook] }] },
    };

send(caseData.prompt);
const messageLog = fs.createWriteStream(path.join(resultDir, 'messages.jsonl'));
let nudges = 0;

try {
  for await (const m of query({
    prompt: input(),
    options: {
      ...options,
      env,
      mcpServers: mcpConfig(sandbox.builder, servers),
      strictMcpConfig: true,
      permissionMode: 'default',
      canUseTool,
      abortController: abort,
      maxBudgetUsd: Number(args.budget || (solo ? 20 : 60)),
      sandbox: guard.sandbox,
    },
  })) {
    messageLog.write(`${JSON.stringify(m)}\n`);
    if (['assistant', 'user', 'result'].includes(m.type)) lastActivity = Date.now();
    if (m.type === 'assistant') {
      for (const b of m.message.content || []) if (b.type === 'tool_use' && (b.name === 'Agent' || b.name === 'Task')) toolAgent[b.id] = b.input?.subagent_type || 'unknown';
      if (m.message.usage) {
        const who = m.parent_tool_use_id ? toolAgent[m.parent_tool_use_id] || 'subagent' : solo ? 'solo-planner' : 'root';
        lastUsage.set(m.message.id || `${lastUsage.size}`, { who, usage: m.message.usage });
      }
    }
    if (m.type === 'result') {
      finalResult = m;
      if (m.subtype === 'error_max_budget_usd') status = 'budget';
      const done = solo ? fs.existsSync(path.join(out, 'plan.md')) : gate || planGateReached(sandbox.builder);
      if (done) {
        gate = true;
        if (status === 'running') status = 'gate';
        close();
      } else if (status !== 'running' || nudges >= 3) {
        if (status === 'running') status = 'ended';
        close();
      } else {
        nudges += 1;
        send(gate ? STOP : 'Continue on your own until the plan is ready. When you need a decision from me, ask it with AskUserQuestion.');
      }
    }
  }
} catch (error) {
  if (status === 'running') status = 'error';
  fs.writeFileSync(path.join(resultDir, 'error.txt'), String(error?.stack || error));
} finally {
  clearTimeout(timer);
  clearInterval(idle);
  messageLog.end();
}

for (const { who, usage } of lastUsage.values()) {
  const u = (usageByAgent[who] ??= { input: 0, cache_write: 0, cache_read: 0, output: 0 });
  u.input += usage.input_tokens || 0;
  u.cache_write += usage.cache_creation_input_tokens || 0;
  u.cache_read += usage.cache_read_input_tokens || 0;
  u.output += usage.output_tokens || 0;
}

const task = solo ? null : activeRun(sandbox.builder) || fs.readdirSync(path.join(sandbox.builder, 'runs')).find((d) => readRunState(sandbox.builder, d));
let metrics = null;
if (solo) {
  copyTree(out, path.join(resultDir, 'out'));
} else {
  copyTree(path.join(sandbox.builder, 'runs'), path.join(resultDir, 'runs'));
  collectSpecs(sandbox.org, path.join(resultDir, 'out', 'specs'));
  const planRun = fs.readdirSync(path.join(sandbox.builder, 'runs')).filter((d) => fs.existsSync(path.join(sandbox.builder, 'runs', d, 'plan.md'))).sort().at(0);
  if (planRun) fs.copyFileSync(path.join(sandbox.builder, 'runs', planRun, 'plan.md'), path.join(resultDir, 'out', 'plan.md'));
  const runPath = planRun || task;
  if (runPath) {
    const events = parseJsonl(fs.readFileSync(path.join(sandbox.builder, 'runs', runPath, 'events.jsonl'), 'utf8'));
    const usage = loadTranscripts(defaultTranscriptsDir(path.join(sandbox.builder, 'runs')));
    const run = analyzeRun(runPath, events, readRunState(sandbox.builder, runPath), usage, executorLeaders(JSON.parse(fs.readFileSync(path.join(sandbox.builder, 'harness', 'flow.json'), 'utf8'))));
    metrics = { agents: Object.fromEntries(Object.entries(run.agents).map(([k, a]) => [k, { ...a, runs: a.runs.size, models: [...a.models] }])), gates: run.gates, corrections: run.corrections };
  }
}

const result = {
  case: caseData.id,
  profile: label,
  setup: profile,
  trial,
  status,
  plan_written: fs.existsSync(path.join(resultDir, 'out', 'plan.md')),
  builder_sha: sandbox.builderSha,
  wall_ms: Date.now() - started,
  cost_usd: finalResult?.total_cost_usd ?? null,
  simulator_cost_usd: simulatorCost,
  model_usage: finalResult?.modelUsage ?? null,
  usage_by_agent: usageByAgent,
  agent_calls: agentCalls,
  denied: [...new Set(denied)],
  containment_violations: guard.violations,
  questions,
  task_manager: stubLog,
  metrics,
};
fs.writeFileSync(path.join(resultDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
if (!args.keep) fs.rmSync(sandbox.org, { recursive: true, force: true });
process.stdout.write(`${caseData.id} ${label} #${trial}: ${status}, plan ${result.plan_written ? 'written' : 'missing'}, ${Math.round(result.wall_ms / 60000)} min, $${(result.cost_usd ?? 0).toFixed(2)} -> ${resultDir}\n`);
