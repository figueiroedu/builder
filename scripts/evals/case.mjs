import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from './lib/args.mjs';
import { defaultTranscriptsDir } from './lib/metrics.mjs';
import { commitAt, copyRepo, dedupeCalls, degrade, findSession, firstUserPrompt, planningAnswers, readJsonl, taskManagerCalls } from './lib/case.mjs';

const args = parseArgs(process.argv.slice(2));
if (!args.run || !args.out) {
  process.stderr.write('usage: node scripts/evals/case.mjs --run <checkout>/runs/<task> --out <checkout>/runs/.evals/cases/<id> [--reference-run <name>] [--findings <findings.json>] [--transcripts <dir>]\n');
  process.exit(2);
}

const runDir = path.resolve(args.run);
const runsDir = path.dirname(runDir);
const task = path.basename(runDir);
const readState = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
const state = readState(runDir);
const slices = fs.readdirSync(runsDir).filter((d) => d.startsWith(`${task}.`)).sort();
const referenceName = args['reference-run'] || (slices.length ? slices[0] : task);
const referenceDir = path.join(runsDir, referenceName);
const referenceState = referenceName === task ? state : readState(referenceDir);

const events = readJsonl(path.join(runDir, 'events.jsonl'));
const referenceEvents = referenceName === task ? [] : readJsonl(path.join(referenceDir, 'events.jsonl'));
const transcripts = args.transcripts || defaultTranscriptsDir(runsDir);
const ids = [...events, ...referenceEvents].filter((e) => e.event === 'subagent_start' && e.agent_id).map((e) => e.agent_id);
const session = findSession(transcripts, ids);
if (!session) {
  process.stderr.write(`no transcript session found for ${task} in ${transcripts}\n`);
  process.exit(1);
}

const mainLines = readJsonl(path.join(transcripts, `${session}.jsonl`));
const prompt = firstUserPrompt(mainLines);
const subDir = path.join(transcripts, session, 'subagents');
const calls = dedupeCalls([
  ...taskManagerCalls(mainLines),
  ...fs.readdirSync(subDir).filter((f) => f.endsWith('.jsonl')).flatMap((f) => taskManagerCalls(readJsonl(path.join(subDir, f)))),
]);

const answers = [...planningAnswers(events).answers, ...planningAnswers(referenceEvents).answers];
const out = path.resolve(args.out);
const repos = Object.entries(referenceState.repos || state.repos || {}).map(([name, r]) => {
  if (!r.checkout || !r.target) return { name, target: r.target || null, copy: null, commit: null };
  const copy = path.join('repos', `${name}.git`);
  copyRepo(r.checkout, path.join(out, copy));
  return { name, target: r.target, copy, commit: commitAt(path.join(out, copy), r.target, state.created_at) };
});

const referencePlan = path.join(referenceDir, 'plan.md');
if (!fs.existsSync(referencePlan)) {
  process.stderr.write(`no approved plan at ${referencePlan}\n`);
  process.exit(1);
}

fs.mkdirSync(path.join(out, 'reference'), { recursive: true });
fs.copyFileSync(referencePlan, path.join(out, 'reference', 'plan.md'));
const plan = fs.readFileSync(referencePlan, 'utf8');
const calibration = [];
for (const f of fs.readdirSync(referenceDir).filter((f) => /^plan-(v\d+|.*discarded).*\.md$/.test(f))) {
  fs.copyFileSync(path.join(referenceDir, f), path.join(out, 'reference', f));
  calibration.push({ name: f, path: `reference/${f}`, expect: 'below' });
}
fs.writeFileSync(path.join(out, 'reference', 'plan-degraded.md'), degrade(plan));
calibration.push({ name: 'plan-degraded.md', path: 'reference/plan-degraded.md', expect: 'below' });

let escapes = [];
if (args.findings && fs.existsSync(args.findings)) {
  const f = JSON.parse(fs.readFileSync(args.findings, 'utf8'));
  escapes = (f.escapes || []).filter((e) => [task, referenceName].includes(e.run)).map(({ from, summary, owner }) => ({ from, summary, owner }));
}

const caseFile = {
  id: path.basename(out),
  task,
  reference_run: referenceName,
  split: slices.length > 0,
  created_at: state.created_at,
  prompt,
  repos,
  checkouts: Object.values(referenceState.repos || state.repos || {}).map((r) => r.checkout).filter(Boolean),
  answers,
  reference: { plan: 'reference/plan.md' },
  calibration,
  escapes,
};
fs.writeFileSync(path.join(out, 'case.json'), `${JSON.stringify(caseFile, null, 2)}\n`);
fs.writeFileSync(path.join(out, 'task-manager.json'), `${JSON.stringify(calls, null, 2)}\n`);
process.stdout.write(`${caseFile.id}: prompt ${prompt ? prompt.length : 0} chars, ${repos.length} repos (${repos.filter((r) => r.commit).length} pinned and copied), ${answers.length} answers, ${calls.length} task manager calls, ${escapes.length} escapes -> ${out}\n`);
