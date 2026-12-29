import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from './lib/args.mjs';
import { clip } from './lib/findings.mjs';
import { composite, deterministic, slicedRuns } from './lib/grade.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const args = parseArgs(process.argv.slice(2));
if (!args.case) {
  process.stderr.write('usage: node scripts/evals/grade.mjs --case <checkout>/runs/.evals/cases/<id> [--calibrate] [--model opus]\n');
  process.exit(2);
}

const caseDir = path.resolve(args.case);
const caseData = JSON.parse(fs.readFileSync(path.join(caseDir, 'case.json'), 'utf8'));
const resultsDir = path.join(path.dirname(path.dirname(caseDir)), 'results', caseData.id);
const template = fs.readFileSync(path.join(repoRoot, 'harness', 'templates', 'plan.md'), 'utf8');
const reference = fs.readFileSync(path.join(caseDir, caseData.reference.plan), 'utf8');
const system = fs.readFileSync(path.join(here, 'prompts', 'plan-judge.md'), 'utf8');
const cacheDir = path.join(resultsDir, 'grade-cache');
fs.mkdirSync(cacheDir, { recursive: true });

const SCHEMA = {
  type: 'object',
  required: ['criteria', 'decisions', 'escapes', 'invented_scope', 'wrong_constraints', 'executable', 'notes'],
  properties: {
    criteria: { type: 'object', required: ['reference_total', 'covered'], properties: { reference_total: { type: 'integer' }, covered: { type: 'integer' } } },
    decisions: { type: 'object', required: ['total', 'respected'], properties: { total: { type: 'integer' }, respected: { type: 'integer' } } },
    escapes: { type: 'object', required: ['total', 'prevented'], properties: { total: { type: 'integer' }, prevented: { type: 'integer' } } },
    invented_scope: { type: 'integer' },
    wrong_constraints: { type: 'integer' },
    executable: { type: 'integer', minimum: 1, maximum: 5 },
    notes: { type: 'string' },
  },
};

function readSpecs(dir) {
  if (!fs.existsSync(dir)) return '';
  const parts = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.md')) parts.push(`### ${path.relative(dir, p)}\n\n${fs.readFileSync(p, 'utf8')}`);
    }
  };
  walk(dir);
  return parts.join('\n\n');
}

let cost = 0;
async function judgePlan(plan, specs) {
  const payload = {
    task: caseData.prompt,
    recorded_decisions: caseData.answers.map((a) => clip(a.text, 3000)),
    reference_plan: clip(reference, 40000),
    known_escapes: caseData.escapes,
    candidate_plan: clip(plan, 40000),
    candidate_specs: clip(specs, 20000),
  };
  const body = JSON.stringify(payload);
  const key = crypto.createHash('sha256').update(`${system}\n${body}\n${args.model || 'opus'}`).digest('hex').slice(0, 24);
  const file = path.join(cacheDir, `${key}.json`);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const { judge } = await import('./lib/claude.mjs');
  const { output, cost_usd } = await judge({ system, prompt: body, schema: SCHEMA, model: args.model || 'opus' });
  cost += cost_usd;
  fs.writeFileSync(file, `${JSON.stringify(output, null, 2)}\n`);
  return output;
}

const grades = [];
if (args.calibrate) {
  for (const c of [{ name: 'reference', path: caseData.reference.plan, expect: 'top' }, ...caseData.calibration]) {
    const plan = fs.readFileSync(path.join(caseDir, c.path), 'utf8');
    const j = await judgePlan(plan, '');
    grades.push({ kind: 'calibration', name: c.name, expect: c.expect, score: composite(j), judge: j });
  }
  const top = grades.find((g) => g.name === 'reference').score;
  const failed = grades.filter((g) => g.expect === 'below' && g.score >= top);
  process.stdout.write(`calibration ${failed.length ? 'FAILED' : 'ok'}: reference ${top}, ${grades.filter((g) => g.expect === 'below').map((g) => `${g.name} ${g.score}`).join(', ')}\n`);
  fs.writeFileSync(path.join(resultsDir, 'calibration.json'), `${JSON.stringify({ ok: !failed.length, grades }, null, 2)}\n`);
} else {
  for (const profile of fs.existsSync(resultsDir) ? fs.readdirSync(resultsDir) : []) {
    const pdir = path.join(resultsDir, profile);
    if (!fs.statSync(pdir).isDirectory() || profile === 'grade-cache') continue;
    for (const t of fs.readdirSync(pdir).filter((d) => d.startsWith('trial-'))) {
      const tdir = path.join(pdir, t);
      const resultFile = path.join(tdir, 'result.json');
      if (!fs.existsSync(resultFile)) continue;
      const result = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
      const planFile = path.join(tdir, 'out', 'plan.md');
      const plan = fs.existsSync(planFile) ? fs.readFileSync(planFile, 'utf8') : '';
      const det = deterministic(result, plan, template);
      let judged = null;
      if (plan) {
        try {
          judged = await judgePlan(plan, readSpecs(path.join(tdir, 'out', 'specs')));
        } catch (error) {
          process.stderr.write(`judge failed for ${profile}/${t}: ${error.message}\n`);
        }
      }
      const runsDir = path.join(tdir, 'runs');
      const sliced = !caseData.split && fs.existsSync(runsDir) && slicedRuns(fs.readdirSync(runsDir));
      grades.push({ kind: 'candidate', profile: result.profile, trial: result.trial, sliced, score: judged ? composite(judged) : 0, deterministic: det, judge: judged });
      process.stdout.write(`${result.profile} #${result.trial}: score ${judged ? composite(judged) : 0}, ${det.wall_min} min${sliced ? ', split the task (left out of the comparison)' : ''}\n`);
    }
  }
  fs.writeFileSync(path.join(resultsDir, 'grades.json'), `${JSON.stringify({ case: caseData.id, split: Boolean(caseData.split), grades }, null, 2)}\n`);
}
process.stdout.write(`judge cost this call: $${cost.toFixed(2)}\n`);
