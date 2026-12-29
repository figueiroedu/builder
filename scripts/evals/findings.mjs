import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from './lib/args.mjs';
import { defaultTranscriptsDir, listRuns, parseJsonl } from './lib/metrics.mjs';
import { DEFAULT_LEADERS, DOWNSTREAM, PLANNING, buildRounds, downstreamFindings, loadAgents, renderFindings, scoreExecutors, triage } from './lib/findings.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const args = parseArgs(process.argv.slice(2), { multi: ['runs', 'transcripts', 'run'] });

if (!args.runs?.length || !args.out) {
  process.stderr.write('usage: node scripts/evals/findings.mjs --runs <checkout>/runs [--runs ...] [--run <name> ...] [--leaders a,b] [--model opus] [--concurrency 3] [--dry-run] --out <checkout>/runs/.evals/findings\n');
  process.exit(2);
}

const flow = JSON.parse(fs.readFileSync(path.join(repoRoot, 'harness', 'flow.json'), 'utf8'));
const leaders = args.leaders ? String(args.leaders).split(',') : DEFAULT_LEADERS;
const executorsOf = Object.fromEntries(Object.entries(flow.leaders).map(([k, v]) => [k, v.executors]));
const prompt = (name) => fs.readFileSync(path.join(here, 'prompts', `${name}.md`), 'utf8');
const describe = (name) => {
  try {
    return fs.readFileSync(path.join(repoRoot, 'agents', `${name}.md`), 'utf8').match(/^description:\s*(.+)$/m)?.[1] || '';
  } catch {
    return '';
  }
};
const responsibilities = (names) => Object.fromEntries(names.map((n) => [n, describe(n)]));
const planningAgents = responsibilities(PLANNING.flatMap((l) => [l, ...executorsOf[l]]));

const ROUND_SCHEMA = {
  type: 'object',
  required: ['points'],
  properties: {
    points: {
      type: 'array',
      items: {
        type: 'object',
        required: ['owner', 'summary', 'duplicate_of', 'accepted', 'substantive', 'blocking', 'addressed_next_round', 'overruled'],
        properties: {
          owner: { type: 'string' },
          summary: { type: 'string' },
          duplicate_of: { type: ['string', 'null'] },
          accepted: { type: 'boolean' },
          substantive: { type: 'boolean' },
          blocking: { type: 'boolean' },
          addressed_next_round: { type: ['boolean', 'null'] },
          overruled: { type: 'boolean' },
        },
      },
    },
  },
};

const ESCAPE_SCHEMA = {
  type: 'object',
  required: ['defects'],
  properties: {
    defects: {
      type: 'array',
      items: {
        type: 'object',
        required: ['from', 'summary', 'owner', 'why'],
        properties: { from: { type: 'string' }, summary: { type: 'string' }, owner: { type: ['string', 'null'] }, why: { type: 'string' } },
      },
    },
  },
};

const cacheDir = path.join(args.out, 'cache');
fs.mkdirSync(cacheDir, { recursive: true });
let cost = 0;
let judgeFn = null;

async function cached(kind, system, payload, schema) {
  const body = JSON.stringify(payload);
  const key = crypto.createHash('sha256').update(`${kind}\n${system}\n${body}\n${args.model || 'opus'}`).digest('hex').slice(0, 24);
  const file = path.join(cacheDir, `${kind}-${key}.json`);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  judgeFn ??= (await import('./lib/claude.mjs')).judge;
  const { output, cost_usd } = await judgeFn({ system, prompt: body, schema, model: args.model || 'opus' });
  cost += cost_usd;
  fs.writeFileSync(file, `${JSON.stringify(output, null, 2)}\n`);
  return output;
}

async function pool(items, size, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }));
  return out;
}

const runs = [];
args.runs.forEach((runsDir, index) => {
  const agents = loadAgents(args.transcripts?.[index] || defaultTranscriptsDir(runsDir));
  for (const run of listRuns(runsDir)) {
    const name = path.basename(run);
    if (args.run?.length && !args.run.includes(name)) continue;
    const events = parseJsonl(fs.readFileSync(path.join(run, 'events.jsonl'), 'utf8'));
    const rounds = buildRounds(events, agents, { leaders: [...new Set([...leaders, ...DOWNSTREAM])], executorsOf });
    runs.push({ name, rounds, downstream: downstreamFindings(rounds, agents) });
  }
});

const toJudge = runs.flatMap((r) => r.rounds.filter((x) => leaders.includes(x.leader) && (x.executors.length || x.result)).map((x) => ({ run: r.name, ...x })));
process.stdout.write(`${runs.length} runs, ${toJudge.length} rounds to judge, ${runs.reduce((n, r) => n + r.downstream.length, 0)} downstream items\n`);

if (args['dry-run']) {
  fs.writeFileSync(path.join(args.out, 'rounds.json'), `${JSON.stringify(toJudge.map((x) => ({ run: x.run, leader: x.leader, round: x.round, status: x.status, executors: x.executors.map((e) => `${e.name} (${e.report.length})`), result: x.result.length })), null, 2)}\n`);
  process.exit(0);
}

const roundSystem = prompt('findings-judge');
const judged = await pool(toJudge, Number(args.concurrency || 3), async (x) => {
  const payload = {
    leader: x.leader,
    round: x.round,
    status: x.status,
    findings: x.findings.map((f) => f.id),
    executors: x.executors.map((e) => ({ name: e.name, report: e.report })),
    result: x.result,
    next_result: x.next_result,
    user_between: x.user_between,
    responsibilities: responsibilities([x.leader, ...(executorsOf[x.leader] || [])]),
  };
  try {
    const out = await cached('round', roundSystem, payload, ROUND_SCHEMA);
    process.stdout.write(`judged ${x.run} ${x.leader} #${x.round}: ${out.points.length} points\n`);
    return { run: x.run, leader: x.leader, round: x.round, status: x.status, executors: x.executors.map((e) => e.name), points: out.points };
  } catch (error) {
    process.stderr.write(`skip ${x.run} ${x.leader} #${x.round}: ${error.message}\n`);
    return null;
  }
});

const escapeSystem = prompt('escapes-judge');
const escapes = (
  await pool(runs.filter((r) => r.downstream.length), Number(args.concurrency || 3), async (r) => {
    try {
      const out = await cached('escapes', escapeSystem, { downstream: r.downstream, planning_agents: planningAgents }, ESCAPE_SCHEMA);
      return out.defects.map((d) => ({ run: r.name, ...d, owner: d.owner && planningAgents[d.owner] !== undefined ? d.owner : null }));
    } catch (error) {
      process.stderr.write(`skip escapes ${r.name}: ${error.message}\n`);
      return [];
    }
  })
).flat();

const kept = judged.filter(Boolean);
const scores = scoreExecutors(kept, escapes);
const suspects = triage(scores);
fs.writeFileSync(path.join(args.out, 'findings.json'), `${JSON.stringify({ runs: runs.map((r) => r.name), rounds: kept, escapes, scores, suspects }, null, 2)}\n`);
fs.writeFileSync(path.join(args.out, 'findings.md'), renderFindings(scores, suspects, { runs: runs.map((r) => r.name), rounds: kept.length, cost }));
process.stdout.write(`judge cost this call: $${cost.toFixed(2)} -> ${args.out}\n`);
