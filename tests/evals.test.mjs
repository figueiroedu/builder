import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { analyzeRun, executorLeaders, isUserCorrection, listRuns, mergeRuns, ownTime, pairIntervals, parseJsonl, projectDirName, transcriptUsage, unionLength } from '../scripts/evals/lib/metrics.mjs';
import { parseArgs } from '../scripts/evals/lib/args.mjs';

const flow = { pipeline: ['planner', 'checker'], leaders: { planner: { executors: ['drafter', 'scout'] }, checker: { executors: ['linter'] } } };
const leaderOf = executorLeaders(flow);
const at = (s) => new Date(Date.UTC(2030, 0, 1, 0, 0, s)).toISOString();
const ev = (event, agent, id, s, extra = {}) => ({ ts: at(s), event, agent, agent_id: id, ...extra });

test('parseJsonl skips blank and broken lines', () => {
  assert.deepEqual(parseJsonl('{"a":1}\n\nnot json\n{"b":2}\n'), [{ a: 1 }, { b: 2 }]);
});

test('projectDirName encodes a path like the transcript store', () => {
  assert.equal(projectDirName('/home/someone/org/builder'), '-home-someone-org-builder');
});

test('parseArgs collects repeated flags', () => {
  assert.deepEqual(parseArgs(['--runs', 'a', '--runs', 'b', '--out', 'o', '--dry'], { multi: ['runs'] }), { runs: ['a', 'b'], out: 'o', dry: true });
});

test('unionLength merges overlapping ranges', () => {
  assert.equal(unionLength([[0, 10], [5, 15], [20, 25], [30, 30]]), 20);
});

test('pairIntervals ends a segment at the last stop before the next start', () => {
  const events = [ev('subagent_start', 'planner', 'p1', 0), ev('subagent_stop', 'planner', 'p1', 10), ev('subagent_stop', 'planner', 'p1', 40), ev('subagent_start', 'planner', 'p1', 100), ev('subagent_stop', 'planner', 'p1', 110), ev('subagent_start', 'scout', 's1', 5)];
  assert.deepEqual(pairIntervals(events), [{ agent: 'planner', agent_id: 'p1', segments: [[Date.parse(at(0)), Date.parse(at(40))], [Date.parse(at(100)), Date.parse(at(110))]] }]);
});

test('ownTime subtracts the time a leader spent waiting on its executors', () => {
  const events = [ev('subagent_start', 'planner', 'p1', 0), ev('subagent_start', 'drafter', 'd1', 10), ev('subagent_start', 'scout', 's1', 15), ev('subagent_stop', 'drafter', 'd1', 30), ev('subagent_stop', 'scout', 's1', 40), ev('subagent_start', 'linter', 'l1', 45), ev('subagent_stop', 'linter', 'l1', 55), ev('subagent_stop', 'planner', 'p1', 60)];
  const intervals = pairIntervals(events);
  const planner = intervals.find((i) => i.agent === 'planner');
  assert.equal(ownTime(planner, intervals, leaderOf), 30000);
});

test('transcriptUsage counts each message once', () => {
  const line = { message: { id: 'm1', model: 'model-a', usage: { input_tokens: 1, cache_creation_input_tokens: 2, cache_read_input_tokens: 3, output_tokens: 4 } } };
  assert.deepEqual(transcriptUsage([line, line, { message: { id: 'm2', usage: { output_tokens: 6 } } }]), { input: 1, cache_write: 2, cache_read: 3, output: 10, model: 'model-a' });
});

test('isUserCorrection ignores relayed agent messages', () => {
  assert.equal(isUserCorrection({ event: 'user_prompt', kind: 'correction', prompt: 'use the other table' }), true);
  assert.equal(isUserCorrection({ event: 'user_prompt', kind: 'correction', prompt: '<agent-message from="x">done' }), false);
  assert.equal(isUserCorrection({ event: 'user_prompt', kind: 'user_answer', prompt: 'yes' }), false);
});

test('analyzeRun and mergeRuns aggregate agents, gates and corrections', () => {
  const events = [
    ev('subagent_start', 'checker', 'c1', 0),
    ev('subagent_start', 'linter', 'l1', 1),
    ev('subagent_stop', 'linter', 'l1', 11),
    ev('subagent_stop', 'checker', 'c1', 20),
    { ts: at(21), event: 'leader_result', agent: 'checker', status: 'rejected', findings: [{ id: 'R1:a', attempts: 0 }, { id: 'R2:b', attempts: 1 }], stalled: ['R2:b'] },
    { ts: at(30), event: 'leader_result', agent: 'checker', status: 'approved' },
    { ts: at(31), event: 'leader_result_blocked', agent: 'checker' },
    { ts: at(32), event: 'user_prompt', kind: 'correction', stage: 'checker', prompt: 'not that' },
  ];
  const usage = { l1: { input: 10, cache_write: 0, cache_read: 100, output: 5, model: 'model-b' } };
  const run = analyzeRun('run-1', events, { stages: { checker: { rounds: 2 } } }, usage, leaderOf);
  const merged = mergeRuns([run, analyzeRun('run-2', [], { stages: { checker: { rounds: 4 } } }, {}, leaderOf)]);
  assert.equal(merged.agents.linter.calls, 1);
  assert.equal(merged.agents.linter.cache_read, 100);
  assert.deepEqual(merged.agents.linter.models, ['model-b']);
  assert.equal(merged.agents.checker.own_ms, 10000);
  const g = merged.gates.checker;
  assert.deepEqual([g.approved, g.rejected, g.findings, g.survived, g.stalled, g.blocked_results, g.rounds_mean, g.rounds_max], [1, 1, 2, 1, 1, 1, 3, 4]);
  assert.deepEqual(merged.corrections, { checker: 1 });
});

test('listRuns skips the evals, maintenance and proposals folders', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'builder-evals-'));
  for (const name of ['TASK-1', '.evals', '.maintenance', 'proposals', 'empty']) fs.mkdirSync(path.join(dir, name));
  for (const name of ['TASK-1', '.evals']) fs.writeFileSync(path.join(dir, name, 'events.jsonl'), '');
  assert.deepEqual(listRuns(dir).map((r) => path.basename(r)), ['TASK-1']);
});
