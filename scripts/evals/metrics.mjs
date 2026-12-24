import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeRun, defaultTranscriptsDir, executorLeaders, listRuns, loadTranscripts, mergeRuns, parseJsonl, renderMarkdown } from './lib/metrics.mjs';
import { parseArgs } from './lib/args.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = parseArgs(process.argv.slice(2), { multi: ['runs', 'transcripts'] });

if (!args.runs?.length || !args.out) {
  process.stderr.write('usage: node scripts/evals/metrics.mjs --runs <checkout>/runs [--runs ...] [--transcripts <dir> ...] --out <checkout>/runs/.evals/metrics\n');
  process.exit(2);
}

const flow = JSON.parse(fs.readFileSync(path.join(repoRoot, 'harness', 'flow.json'), 'utf8'));
const leaderOf = executorLeaders(flow);
const results = [];

args.runs.forEach((runsDir, index) => {
  const transcripts = args.transcripts?.[index] || defaultTranscriptsDir(runsDir);
  const usage = loadTranscripts(transcripts);
  for (const run of listRuns(runsDir)) {
    const events = parseJsonl(fs.readFileSync(path.join(run, 'events.jsonl'), 'utf8'));
    let state = null;
    try {
      state = JSON.parse(fs.readFileSync(path.join(run, 'state.json'), 'utf8'));
    } catch {
      state = null;
    }
    results.push(analyzeRun(path.basename(run), events, state, usage, leaderOf));
  }
});

const merged = mergeRuns(results);
fs.mkdirSync(args.out, { recursive: true });
fs.writeFileSync(path.join(args.out, 'metrics.json'), `${JSON.stringify({ merged, runs: results.map((r) => ({ ...r, agents: Object.fromEntries(Object.entries(r.agents).map(([k, a]) => [k, { ...a, runs: a.runs.size, models: [...a.models] }])) })) }, null, 2)}\n`);
fs.writeFileSync(path.join(args.out, 'metrics.md'), renderMarkdown(merged, flow));
process.stdout.write(`${merged.runs.length} runs -> ${args.out}\n`);
