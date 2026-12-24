import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SKIPPED_RUN_DIRS = new Set(['.evals', '.maintenance', 'proposals']);

export function parseJsonl(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      continue;
    }
  }
  return out;
}

export function projectDirName(checkout) {
  return path.resolve(checkout).replace(/[^A-Za-z0-9]/g, '-');
}

export function executorLeaders(flow) {
  const map = {};
  for (const [leader, def] of Object.entries(flow.leaders)) {
    for (const executor of def.executors) map[executor] = leader;
  }
  return map;
}

export function pairIntervals(events) {
  const byId = {};
  for (const e of events) {
    if (!e.agent_id) continue;
    if (e.event === 'subagent_start') {
      const entry = (byId[e.agent_id] ??= { agent: e.agent, agent_id: e.agent_id, segments: [] });
      entry.segments.push([Date.parse(e.ts), null]);
    } else if (e.event === 'subagent_stop' && byId[e.agent_id]) {
      byId[e.agent_id].segments.at(-1)[1] = Date.parse(e.ts);
    }
  }
  return Object.values(byId)
    .map((i) => ({ ...i, segments: i.segments.filter(([a, b]) => b !== null && b >= a) }))
    .filter((i) => i.segments.length);
}

export function unionLength(ranges) {
  const sorted = ranges.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  let total = 0;
  let cur = null;
  for (const [a, b] of sorted) {
    if (!cur || a > cur[1]) {
      if (cur) total += cur[1] - cur[0];
      cur = [a, b];
    } else cur[1] = Math.max(cur[1], b);
  }
  if (cur) total += cur[1] - cur[0];
  return total;
}

export function overlaps(a, b) {
  const out = [];
  for (const [s1, e1] of a) for (const [s2, e2] of b) if (Math.min(e1, e2) > Math.max(s1, s2)) out.push([Math.max(s1, s2), Math.min(e1, e2)]);
  return out;
}

export function ownTime(interval, intervals, leaderOf) {
  const children = intervals.filter((i) => i !== interval && leaderOf[i.agent] === interval.agent).flatMap((i) => i.segments);
  return unionLength(interval.segments) - unionLength(overlaps(interval.segments, children));
}

export function isUserCorrection(e) {
  if (e.event !== 'user_prompt' || e.kind !== 'correction') return false;
  const text = String(e.prompt || '').trimStart();
  return !text.startsWith('<agent-message') && !text.startsWith('<task-notification');
}

export function transcriptUsage(lines) {
  const seen = new Set();
  const usage = { input: 0, cache_write: 0, cache_read: 0, output: 0, model: null };
  for (const entry of lines) {
    const m = entry?.message;
    if (!m?.usage) continue;
    const key = m.id || entry.uuid;
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    usage.input += m.usage.input_tokens || 0;
    usage.cache_write += m.usage.cache_creation_input_tokens || 0;
    usage.cache_read += m.usage.cache_read_input_tokens || 0;
    usage.output += m.usage.output_tokens || 0;
    if (m.model && !m.model.startsWith('<')) usage.model = m.model;
  }
  return usage;
}

export function loadTranscripts(dir) {
  const byId = {};
  if (!dir || !fs.existsSync(dir)) return byId;
  for (const session of fs.readdirSync(dir)) {
    const sub = path.join(dir, session, 'subagents');
    if (!fs.existsSync(sub)) continue;
    for (const file of fs.readdirSync(sub)) {
      const match = file.match(/^agent-(.+)\.jsonl$/);
      if (!match) continue;
      const usage = transcriptUsage(parseJsonl(fs.readFileSync(path.join(sub, file), 'utf8')));
      const meta = path.join(sub, `agent-${match[1]}.meta.json`);
      if (!usage.model && fs.existsSync(meta)) {
        try {
          usage.model = JSON.parse(fs.readFileSync(meta, 'utf8')).model || null;
        } catch {
          usage.model = null;
        }
      }
      byId[match[1]] = usage;
    }
  }
  return byId;
}

export function defaultTranscriptsDir(runsDir) {
  return path.join(os.homedir(), '.claude', 'projects', projectDirName(path.dirname(path.resolve(runsDir))));
}

export function listRuns(runsDir) {
  return fs
    .readdirSync(runsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !SKIPPED_RUN_DIRS.has(d.name) && fs.existsSync(path.join(runsDir, d.name, 'events.jsonl')))
    .map((d) => path.join(runsDir, d.name));
}

function emptyAgent() {
  return { calls: 0, runs: new Set(), own_ms: 0, wall_ms: 0, input: 0, cache_write: 0, cache_read: 0, output: 0, models: new Set() };
}

function emptyGate() {
  return { runs: 0, results: 0, approved: 0, rejected: 0, blocked: 0, findings: 0, rejections_with_findings: 0, survived: 0, stalled: 0, rounds: [], blocked_results: 0, converted: 0 };
}

export function analyzeRun(name, events, state, usageById, leaderOf) {
  const intervals = pairIntervals(events);
  const agents = {};
  for (const i of intervals) {
    const a = (agents[i.agent] ??= emptyAgent());
    a.calls += 1;
    a.runs.add(name);
    a.wall_ms += unionLength(i.segments);
    a.own_ms += ownTime(i, intervals, leaderOf);
    const u = usageById[i.agent_id];
    if (u) {
      a.input += u.input;
      a.cache_write += u.cache_write;
      a.cache_read += u.cache_read;
      a.output += u.output;
      if (u.model) a.models.add(u.model);
    }
  }
  const gates = {};
  const corrections = {};
  for (const e of events) {
    if (e.event === 'leader_result') {
      const g = (gates[e.agent] ??= emptyGate());
      g.results += 1;
      if (e.status in g) g[e.status] += 1;
      if (Array.isArray(e.findings) && e.findings.length) {
        g.findings += e.findings.length;
        g.rejections_with_findings += 1;
        g.survived += e.findings.filter((f) => (f.attempts || 0) > 0).length;
      }
      if (e.stalled) g.stalled += 1;
    } else if (e.event === 'leader_result_blocked') (gates[e.agent] ??= emptyGate()).blocked_results += 1;
    else if (e.event === 'leader_result_converted') (gates[e.agent] ??= emptyGate()).converted += 1;
    else if (isUserCorrection(e)) corrections[e.stage || 'unknown'] = (corrections[e.stage || 'unknown'] || 0) + 1;
  }
  for (const [leader, s] of Object.entries(state?.stages || {})) {
    const g = (gates[leader] ??= emptyGate());
    if (typeof s.rounds === 'number') g.rounds.push(s.rounds);
  }
  for (const g of Object.values(gates)) g.runs = 1;
  return { name, agents, gates, corrections };
}

export function mergeRuns(runs) {
  const agents = {};
  const gates = {};
  const corrections = {};
  for (const r of runs) {
    for (const [k, a] of Object.entries(r.agents)) {
      const t = (agents[k] ??= emptyAgent());
      for (const f of ['calls', 'own_ms', 'wall_ms', 'input', 'cache_write', 'cache_read', 'output']) t[f] += a[f];
      a.runs.forEach((x) => t.runs.add(x));
      a.models.forEach((x) => t.models.add(x));
    }
    for (const [k, g] of Object.entries(r.gates)) {
      const t = (gates[k] ??= emptyGate());
      for (const f of Object.keys(t)) {
        if (f === 'rounds') t.rounds.push(...g.rounds);
        else t[f] += g[f];
      }
    }
    for (const [k, n] of Object.entries(r.corrections)) corrections[k] = (corrections[k] || 0) + n;
  }
  const outAgents = Object.fromEntries(
    Object.entries(agents).map(([k, a]) => [k, { ...a, runs: a.runs.size, models: [...a.models].sort() }]),
  );
  const outGates = Object.fromEntries(
    Object.entries(gates).map(([k, g]) => {
      const sum = g.rounds.reduce((x, y) => x + y, 0);
      return [k, { ...g, rounds_total: sum, rounds_mean: g.rounds.length ? sum / g.rounds.length : 0, rounds_max: g.rounds.length ? Math.max(...g.rounds) : 0 }];
    }),
  );
  return { runs: runs.map((r) => r.name), agents: outAgents, gates: outGates, corrections };
}

const minutes = (ms) => (ms / 60000).toFixed(0);
const millions = (n) => (n / 1e6).toFixed(1);
const thousands = (n) => (n / 1e3).toFixed(0);

export function renderMarkdown(result, flow) {
  const roleOf = (name) => (flow.leaders[name] ? 'leader' : executorLeaders(flow)[name] || (name === flow.root?.name ? 'root' : 'support'));
  const lines = [`# Agent metrics`, '', `Runs: ${result.runs.length}`, '', '## Agents', ''];
  lines.push('| agent | role | calls | runs | own min | wall min | input M | cache read M | output K | models |');
  lines.push('|---|---|---:|---:|---:|---:|---:|---:|---:|---|');
  const rows = Object.entries(result.agents).sort((a, b) => b[1].input + b[1].cache_write + b[1].cache_read - (a[1].input + a[1].cache_write + a[1].cache_read));
  for (const [k, a] of rows) {
    lines.push(`| ${k} | ${roleOf(k)} | ${a.calls} | ${a.runs} | ${minutes(a.own_ms)} | ${minutes(a.wall_ms)} | ${millions(a.input + a.cache_write)} | ${millions(a.cache_read)} | ${thousands(a.output)} | ${a.models.join(', ')} |`);
  }
  lines.push('', '## Leaders and gates', '');
  lines.push('| leader | results | approved | rejected | blocked | rounds mean | rounds max | findings | findings per rejection | survived a fix | stalled | contract blocks |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  const order = flow.pipeline;
  const gateRows = Object.entries(result.gates).sort((a, b) => (order.indexOf(a[0]) + 99) % 99 - ((order.indexOf(b[0]) + 99) % 99));
  for (const [k, g] of gateRows) {
    const per = g.rejections_with_findings ? (g.findings / g.rejections_with_findings).toFixed(1) : '-';
    lines.push(`| ${k} | ${g.results} | ${g.approved} | ${g.rejected} | ${g.blocked} | ${g.rounds_mean.toFixed(1)} | ${g.rounds_max} | ${g.findings} | ${per} | ${g.survived} | ${g.stalled} | ${g.blocked_results} |`);
  }
  lines.push('', '## User corrections by stage', '');
  for (const [k, n] of Object.entries(result.corrections).sort((a, b) => b[1] - a[1])) lines.push(`- ${k}: ${n}`);
  lines.push('');
  return lines.join('\n');
}
