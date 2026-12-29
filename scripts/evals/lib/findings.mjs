import fs from 'node:fs';
import path from 'node:path';
import { isUserCorrection, parseJsonl } from './metrics.mjs';

export const DEFAULT_LEADERS = ['task-splitter', 'feature-refiner', 'plan-analyzer', 'reviewer', 'security-auditor', 'tester'];
export const DOWNSTREAM = ['reviewer', 'security-auditor', 'tester', 'task-finisher'];
export const PLANNING = ['task-splitter', 'feature-refiner', 'plan-analyzer'];
const RESULT_BLOCK = '```builder-result';

export function messageTexts(lines) {
  const out = [];
  for (const entry of lines) {
    if (entry?.type !== 'assistant' || !Array.isArray(entry.message?.content)) continue;
    const text = entry.message.content
      .map((c) => (c.type === 'text' ? c.text : c.type === 'tool_use' && c.name === 'SubagentHandback' ? String(c.input?.message || '') : ''))
      .filter(Boolean)
      .join('\n')
      .trim();
    if (text) out.push({ ts: Date.parse(entry.timestamp), text });
  }
  return out;
}

export function loadAgents(dir) {
  const agents = {};
  if (!dir || !fs.existsSync(dir)) return agents;
  for (const session of fs.readdirSync(dir)) {
    const sub = path.join(dir, session, 'subagents');
    if (!fs.existsSync(sub)) continue;
    for (const file of fs.readdirSync(sub)) {
      const match = file.match(/^agent-(.+)\.jsonl$/);
      if (!match) continue;
      let meta = {};
      try {
        meta = JSON.parse(fs.readFileSync(path.join(sub, `agent-${match[1]}.meta.json`), 'utf8'));
      } catch {
        meta = {};
      }
      agents[match[1]] = { id: match[1], type: meta.agentType || null, parent: meta.parentAgentId || null, texts: messageTexts(parseJsonl(fs.readFileSync(path.join(sub, file), 'utf8'))) };
    }
  }
  return agents;
}

export function textAt(agent, until, { requireBlock = false, after = -Infinity } = {}) {
  const candidates = (agent?.texts || []).filter((t) => t.ts <= until && t.ts > after && (!requireBlock || t.text.includes(RESULT_BLOCK)));
  return candidates.at(-1)?.text || null;
}

export function leaderAgentId(events, index) {
  const e = events[index];
  if (e.agent_id) return e.agent_id;
  for (let i = index - 1; i >= 0; i -= 1) {
    const prev = events[i];
    if (prev.event === 'subagent_stop' && prev.agent === e.agent && prev.agent_id) return prev.agent_id;
  }
  return null;
}

export function clip(text, limit) {
  if (!text) return '';
  if (text.length <= limit) return text;
  const head = Math.floor(limit * 0.4);
  return `${text.slice(0, head)}\n[... cut ${text.length - limit} characters ...]\n${text.slice(text.length - (limit - head))}`;
}

export function buildRounds(events, agents, { leaders = DEFAULT_LEADERS, executorsOf, limit = 12000 } = {}) {
  const rounds = [];
  const lastByAgent = {};
  const count = {};
  events.forEach((e, index) => {
    if (e.event !== 'leader_result' || !leaders.includes(e.agent)) return;
    const id = leaderAgentId(events, index);
    const ts = Date.parse(e.ts);
    const after = id ? lastByAgent[id] ?? -Infinity : -Infinity;
    if (id) lastByAgent[id] = ts;
    count[e.agent] = (count[e.agent] || 0) + 1;
    const expected = new Set(executorsOf[e.agent] || []);
    const executors = Object.values(agents)
      .filter((a) => a.parent === id && expected.has(a.type))
      .map((a) => ({ name: a.type, report: clip(textAt(a, ts + 5000, { after }), limit) }))
      .filter((x) => x.report);
    rounds.push({
      leader: e.agent,
      round: count[e.agent],
      ts,
      status: e.status,
      findings: e.findings || [],
      result: clip(textAt(agents[id], ts + 5000, { requireBlock: true, after }), limit),
      executors,
    });
  });
  rounds.forEach((r, i) => {
    const next = rounds.slice(i + 1).find((x) => x.leader === r.leader);
    r.next_result = next ? clip(next.result, Math.floor(limit / 2)) : null;
    const until = next ? next.ts : Infinity;
    r.user_between = events
      .filter((e) => e.event === 'user_prompt' && Date.parse(e.ts) > r.ts && Date.parse(e.ts) < until && (e.kind !== 'correction' || isUserCorrection(e)))
      .map((e) => clip(e.prompt, 1500));
  });
  return rounds;
}

export function downstreamFindings(rounds, agents, limit = 6000) {
  const items = rounds.filter((r) => DOWNSTREAM.includes(r.leader) && r.status === 'rejected').map((r) => ({ from: r.leader, round: r.round, text: clip(r.result, limit) }));
  for (const a of Object.values(agents)) {
    if (a.type !== 'comment-analyzer') continue;
    const text = a.texts.at(-1)?.text;
    if (text) items.push({ from: 'comment-analyzer', round: null, text: clip(text, limit) });
  }
  return items;
}

function emptyScore() {
  return { points: 0, useful: 0, unique: 0, accepted: 0, substantive: 0, blocking: 0, wording_blocking: 0, overruled: 0, addressed: 0, sole_blocker_rounds: 0, wording_only_rounds: 0, escapes: 0, rounds_present: 0 };
}

export function scoreExecutors(judged, escapes) {
  const scores = {};
  for (const r of judged) {
    for (const name of new Set(r.executors)) (scores[name] ??= emptyScore()).rounds_present += 1;
    const blockingOwners = new Set();
    let blockingWording = true;
    let blockingCount = 0;
    for (const p of r.points) {
      const s = (scores[p.owner] ??= emptyScore());
      s.points += 1;
      if (!p.duplicate_of) s.unique += 1;
      if (!p.duplicate_of && p.accepted && p.substantive) s.useful += 1;
      if (p.accepted) s.accepted += 1;
      if (p.substantive) s.substantive += 1;
      if (p.overruled) s.overruled += 1;
      if (p.addressed_next_round === true) s.addressed += 1;
      if (p.blocking && p.accepted) {
        s.blocking += 1;
        if (!p.substantive) s.wording_blocking += 1;
        blockingOwners.add(p.owner);
        blockingCount += 1;
        if (p.substantive) blockingWording = false;
      }
    }
    if (r.status === 'rejected' && blockingOwners.size === 1) {
      const [owner] = blockingOwners;
      scores[owner].sole_blocker_rounds += 1;
      if (blockingWording && blockingCount) scores[owner].wording_only_rounds += 1;
    }
  }
  for (const e of escapes) if (e.owner) (scores[e.owner] ??= emptyScore()).escapes += 1;
  return scores;
}

const pct = (a, b) => (b ? a / b : null);

export function triage(scores, { minPoints = 5, usefulShare = 0.25 } = {}) {
  const suspects = [];
  for (const [name, s] of Object.entries(scores)) {
    const reasons = [];
    const useful = pct(s.useful, s.points);
    if (s.rounds_present && s.points === 0) reasons.push('ran without raising or contributing anything the judge could tell apart');
    if (s.points >= minPoints && useful < usefulShare) reasons.push(`only ${s.useful} of its ${s.points} points (${Math.round(useful * 100)}%) were unique, accepted and substantive`);
    if (s.wording_only_rounds > 0) reasons.push(`alone caused ${s.wording_only_rounds} rejection(s) on wording`);
    if (s.overruled >= minPoints && pct(s.overruled, s.points) >= 0.3) reasons.push(`${s.overruled} of its points were overruled`);
    if (reasons.length) suspects.push({ name, useful_share: useful, reasons });
  }
  return suspects.sort((a, b) => (a.useful_share ?? -1) - (b.useful_share ?? -1));
}

export function renderFindings(scores, suspects, meta) {
  const p = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '-');
  const lines = ['# Findings analysis', '', `Runs: ${meta.runs.join(', ')} · rounds judged: ${meta.rounds} · judge cost: $${meta.cost.toFixed(2)}`, '', '## Per agent', ''];
  lines.push('| agent | rounds | points | useful | unique | accepted | substantive | blocking | wording blocking | sole blocker | wording-only rejections | overruled | addressed | escapes |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const [k, s] of Object.entries(scores).sort((a, b) => b[1].points - a[1].points)) {
    lines.push(`| ${k} | ${s.rounds_present} | ${s.points} | ${p(s.useful, s.points)} | ${p(s.unique, s.points)} | ${p(s.accepted, s.points)} | ${p(s.substantive, s.points)} | ${s.blocking} | ${s.wording_blocking} | ${s.sole_blocker_rounds} | ${s.wording_only_rounds} | ${s.overruled} | ${s.addressed} | ${s.escapes} |`);
  }
  lines.push('', 'A useful point is unique, accepted by the Leader and substantive at once.', '', '## Suspects for the ablation', '');
  if (!suspects.length) lines.push('None.');
  for (const s of suspects) lines.push(`- **${s.name}**: ${s.reasons.join('; ')}`);
  lines.push('');
  return lines.join('\n');
}
