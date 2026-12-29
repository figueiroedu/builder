import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isUserCorrection, parseJsonl } from './metrics.mjs';
import { PLANNING } from './findings.mjs';

export const TASK_MANAGER_PREFIXES = ['mcp__linear__', 'mcp__atlassian__'];

export function findSession(transcriptsDir, agentIds) {
  const wanted = new Set(agentIds);
  const counts = {};
  for (const session of fs.readdirSync(transcriptsDir)) {
    const sub = path.join(transcriptsDir, session, 'subagents');
    if (!fs.existsSync(sub)) continue;
    for (const file of fs.readdirSync(sub)) {
      const id = file.match(/^agent-(.+)\.jsonl$/)?.[1];
      if (id && wanted.has(id)) counts[session] = (counts[session] || 0) + 1;
    }
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}

function userText(entry) {
  if (entry?.type !== 'user' || entry.isMeta || entry.isSidechain) return null;
  const c = entry.message?.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c) && c.every((b) => b.type === 'text')) return c.map((b) => b.text).join('\n');
  return null;
}

export function firstUserPrompt(lines) {
  for (const entry of lines) {
    const text = userText(entry);
    if (!text || !text.trim()) continue;
    const t = text.trim();
    if (t.startsWith('<command-') || t.startsWith('<local-command') || t.startsWith('<agent-message') || t.startsWith('<task-notification') || t.startsWith('Caveat:')) continue;
    return t;
  }
  return null;
}

export function taskManagerCalls(lines) {
  const pending = {};
  const calls = [];
  for (const entry of lines) {
    for (const b of Array.isArray(entry?.message?.content) ? entry.message.content : []) {
      if (b.type === 'tool_use' && TASK_MANAGER_PREFIXES.some((p) => b.name?.startsWith(p))) pending[b.id] = { tool: b.name, input: b.input || {} };
      else if (b.type === 'tool_result' && pending[b.tool_use_id]) {
        const content = Array.isArray(b.content) ? b.content.filter((x) => x.type === 'text').map((x) => x.text).join('\n') : String(b.content ?? '');
        if (!b.is_error) calls.push({ ...pending[b.tool_use_id], output: content });
        delete pending[b.tool_use_id];
      }
    }
  }
  return calls;
}

export function dedupeCalls(calls) {
  const seen = new Map();
  for (const c of calls) seen.set(`${c.tool}\n${stableJson(c.input)}`, c);
  return [...seen.values()];
}

export function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableJson(value[k])}`).join(',')}}`;
  return JSON.stringify(value);
}

export function planningAnswers(events) {
  const out = [];
  let stage = null;
  let lastPlanningTs = -Infinity;
  for (const e of events) {
    if (e.event === 'dispatch' && e.child) stage = e.child;
    if (e.event === 'leader_result' && PLANNING.includes(e.agent)) lastPlanningTs = Date.parse(e.ts);
    if (e.event !== 'user_prompt') continue;
    const at = e.stage || stage;
    if (!PLANNING.includes(at)) continue;
    if (e.kind === 'correction' && !isUserCorrection(e)) continue;
    out.push({ kind: e.kind, stage: at, text: e.prompt });
  }
  return { answers: out, last_planning_ts: lastPlanningTs };
}

export function copyRepo(checkout, dest) {
  if (fs.existsSync(dest)) return dest;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const r = spawnSync('git', ['clone', '-q', '--mirror', '--no-hardlinks', checkout, dest], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`could not copy ${checkout}: ${r.stderr.trim()}`);
  return dest;
}

export function commitAt(repo, target, createdAt) {
  for (const ref of [`origin/${target}`, target]) {
    const r = spawnSync('git', ['-C', repo, 'rev-list', '-1', `--before=${createdAt}`, ref], { encoding: 'utf8' });
    const sha = r.stdout?.trim();
    if (r.status === 0 && sha) return { ref, sha };
  }
  return null;
}

export function degrade(plan) {
  const parts = plan.split(/\n(?=## )/);
  if (parts.length < 3) return plan.slice(0, Math.floor(plan.length / 2));
  return parts.filter((_, i) => i === 0 || i % 2 === 1).join('\n');
}

export function readJsonl(file) {
  return fs.existsSync(file) ? parseJsonl(fs.readFileSync(file, 'utf8')) : [];
}
