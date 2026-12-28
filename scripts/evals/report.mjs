import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from './lib/args.mjs';
import { executorLeaders } from './lib/metrics.mjs';
import { duplicateTargets, profileStats, verdict } from './lib/report.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const args = parseArgs(process.argv.slice(2), { multi: ['metrics', 'findings', 'results'] });
if (!args.out) {
  process.stderr.write('usage: node scripts/evals/report.mjs [--metrics <metrics.json> ...] [--findings <findings.json> ...] [--results <runs/.evals/results> ...] --out <report.md>\n');
  process.exit(2);
}

const flow = JSON.parse(fs.readFileSync(path.join(repoRoot, 'harness', 'flow.json'), 'utf8'));
const leaderOf = executorLeaders(flow);
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

const agents = {};
for (const f of args.metrics || []) {
  for (const [k, a] of Object.entries(readJson(f).merged.agents)) {
    const t = (agents[k] ??= { calls: 0, own_ms: 0, tokens: 0 });
    t.calls += a.calls;
    t.own_ms += a.own_ms;
    t.tokens += a.input + a.cache_write + a.output;
  }
}

const scores = {};
const rounds = [];
for (const f of args.findings || []) {
  const data = readJson(f);
  rounds.push(...data.rounds);
  for (const [k, s] of Object.entries(data.scores)) {
    const t = (scores[k] ??= {});
    for (const [field, v] of Object.entries(s)) t[field] = (t[field] || 0) + v;
  }
}
const mergeTo = duplicateTargets(rounds);

const cases = [];
for (const dir of args.results || []) {
  if (!fs.existsSync(dir)) continue;
  for (const c of fs.readdirSync(dir)) {
    const g = path.join(dir, c, 'grades.json');
    if (fs.existsSync(g)) cases.push(readJson(g));
  }
}
const stats = profileStats(cases);

const lines = ['# Agent scorecard', ''];
lines.push(`Sources: ${(args.metrics || []).length} metrics, ${(args.findings || []).length} findings, ${cases.filter((c) => !c.split).length} ablation cases${cases.some((c) => c.split) ? ` (left out because the task was split: ${cases.filter((c) => c.split).map((c) => c.case).join(', ')})` : ''}. Noise: ${stats.noise.toFixed(1)} points${stats.noise_measured ? '' : ' (floor, not measured)'}.`, '');
if (Object.keys(stats.profiles).length) {
  lines.push('## Planning setups', '', '| profile | cases | score | delta vs full | wall min | cost $ | questions | trials that split the task |', '|---|---:|---:|---:|---:|---:|---:|---:|');
  const f = (x, d = 1) => (x === null || x === undefined ? '-' : x.toFixed(d));
  for (const [p, s] of Object.entries(stats.profiles).sort((a, b) => (a[0] === 'full' ? -1 : b[0] === 'full' ? 1 : a[0].localeCompare(b[0])))) {
    lines.push(`| ${p} | ${s.cases} | ${f(s.score)} | ${p === 'full' ? '-' : f(s.delta)} | ${f(s.wall_min, 0)} | ${f(s.cost_usd, 2)} | ${f(s.questions)} | ${s.sliced} |`);
  }
  lines.push('');
}

lines.push('## Agents', '', '| agent | stage | calls | own min | tokens M | points | useful | wording-only rejections | escapes | ablation delta | verdict | why |', '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|---|');
const names = new Set([...Object.keys(agents), ...Object.keys(scores)]);
const rows = [];
for (const name of names) {
  if (flow.leaders[name] || name === flow.root?.name || !leaderOf[name]) continue;
  const a = agents[name] || { calls: 0, own_ms: 0, tokens: 0 };
  const s = scores[name] || null;
  const ablation = stats.profiles[`without_${name}`] || stats.profiles[`without:${name}`];
  const v = verdict({ delta: ablation?.delta ?? null, noise: stats.noise, findings: s, mergeInto: mergeTo[name] || null });
  rows.push({ name, stage: leaderOf[name], a, s, delta: ablation?.delta ?? null, v });
}
const order = flow.pipeline;
rows.sort((x, y) => order.indexOf(x.stage) - order.indexOf(y.stage) || x.name.localeCompare(y.name));
for (const r of rows) {
  const useful = r.s?.points ? `${Math.round((r.s.useful / r.s.points) * 100)}%` : '-';
  const verdictText = r.v.pending ? `${r.v.verdict} (pending ${r.v.pending})` : r.v.verdict;
  lines.push(`| ${r.name} | ${r.stage} | ${r.a.calls} | ${Math.round(r.a.own_ms / 60000)} | ${(r.a.tokens / 1e6).toFixed(1)} | ${r.s?.points ?? '-'} | ${useful} | ${r.s?.wording_only_rounds ?? '-'} | ${r.s?.escapes ?? '-'} | ${r.delta === null ? '-' : r.delta.toFixed(1)} | ${verdictText} | ${r.v.why} |`);
}
lines.push('', 'Verdicts are suggestions for the discussion on corrections; none is applied by the evals.', '');
fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
fs.writeFileSync(args.out, lines.join('\n'));
process.stdout.write(`${rows.length} agents -> ${args.out}\n`);
