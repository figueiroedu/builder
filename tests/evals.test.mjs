import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { analyzeRun, executorLeaders, isUserCorrection, listRuns, mergeRuns, ownTime, pairIntervals, parseJsonl, projectDirName, transcriptUsage, unionLength } from '../scripts/evals/lib/metrics.mjs';
import { parseArgs } from '../scripts/evals/lib/args.mjs';
import { composite, countCriteria, deterministic, sectionCoverage, slicedRuns } from '../scripts/evals/lib/grade.mjs';
import { duplicateTargets, profileStats, verdict } from '../scripts/evals/lib/report.mjs';
import { NO_RECORD, matchCall } from '../scripts/evals/lib/stub.mjs';
import { commitAt, copyRepo, dedupeCalls, degrade, firstUserPrompt, planningAnswers, stableJson, taskManagerCalls } from '../scripts/evals/lib/case.mjs';
import { fallbackAnswer, toUpdatedInput } from '../scripts/evals/lib/user.mjs';
import { offendingPaths } from '../scripts/evals/lib/guard.mjs';
import { createSandbox } from '../scripts/evals/lib/sandbox.mjs';
import { execFileSync } from 'node:child_process';
import { buildRounds, clip, messageTexts, scoreExecutors, triage } from '../scripts/evals/lib/findings.mjs';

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

test('messageTexts reads text blocks and subagent hand-backs', () => {
  const lines = [
    { type: 'assistant', timestamp: at(1), message: { content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'looking' }] } },
    { type: 'assistant', timestamp: at(2), message: { content: [{ type: 'tool_use', name: 'SubagentHandback', input: { message: 'final report' } }] } },
    { type: 'user', timestamp: at(3), message: { content: 'ignored' } },
  ];
  assert.deepEqual(messageTexts(lines).map((t) => t.text), ['looking', 'final report']);
});

test('clip keeps the start and the end of a long text', () => {
  const out = clip(`${'a'.repeat(50)}${'z'.repeat(50)}`, 20);
  assert.ok(out.startsWith('aaaaaaaa'));
  assert.ok(out.endsWith('zzzzzzzzzzzz'));
  assert.match(out, /cut 80 characters/);
});

test('buildRounds groups executor reports under the leader result they fed', () => {
  const agents = {
    c1: { id: 'c1', type: 'checker', parent: null, texts: [{ ts: Date.parse(at(20)), text: 'verdict 1\n```builder-result\n{}\n```' }, { ts: Date.parse(at(60)), text: 'verdict 2\n```builder-result\n{}\n```' }] },
    l1: { id: 'l1', type: 'linter', parent: 'c1', texts: [{ ts: Date.parse(at(10)), text: 'F1 missing test' }] },
    l2: { id: 'l2', type: 'linter', parent: 'c1', texts: [{ ts: Date.parse(at(50)), text: 'all fixed' }] },
    x1: { id: 'x1', type: 'stranger', parent: 'c1', texts: [{ ts: Date.parse(at(11)), text: 'not of this stage' }] },
  };
  const events = [
    { ts: at(21), event: 'leader_result', agent: 'checker', agent_id: 'c1', status: 'rejected', findings: [{ id: 'F1' }] },
    { ts: at(30), event: 'user_prompt', kind: 'correction', prompt: 'keep the old name' },
    { ts: at(61), event: 'leader_result', agent: 'checker', agent_id: 'c1', status: 'approved' },
  ];
  const rounds = buildRounds(events, agents, { leaders: ['checker'], executorsOf: { checker: ['linter'] } });
  assert.equal(rounds.length, 2);
  assert.deepEqual(rounds[0].executors, [{ name: 'linter', report: 'F1 missing test' }]);
  assert.deepEqual(rounds[1].executors, [{ name: 'linter', report: 'all fixed' }]);
  assert.match(rounds[0].result, /verdict 1/);
  assert.match(rounds[0].next_result, /verdict 2/);
  assert.deepEqual(rounds[0].user_between, ['keep the old name']);
});

test('scoreExecutors and triage flag an executor that rejects alone on wording', () => {
  const point = (owner, extra = {}) => ({ owner, summary: 's', duplicate_of: null, accepted: true, substantive: true, blocking: false, addressed_next_round: null, overruled: false, ...extra });
  const judged = [
    { status: 'rejected', executors: ['linter', 'scout'], points: [point('linter', { substantive: false, blocking: true }), point('linter', { substantive: false, blocking: true }), point('scout')] },
    { status: 'approved', executors: ['linter', 'scout'], points: [point('linter', { substantive: false, duplicate_of: 'scout' }), point('scout')] },
    { status: 'approved', executors: ['idle'], points: [] },
  ];
  const scores = scoreExecutors(judged, [{ owner: 'scout' }]);
  assert.deepEqual([scores.linter.points, scores.linter.unique, scores.linter.wording_blocking, scores.linter.wording_only_rounds], [3, 2, 2, 1]);
  for (let i = 0; i < 3; i += 1) judged[1].points.push(point('linter', { substantive: false }));
  const more = scoreExecutors(judged, []);
  assert.match(triage(more).find((x) => x.name === 'linter').reasons.join(';'), /0 of its 6 points/);
  assert.equal(scores.scout.escapes, 1);
  const suspects = Object.fromEntries(triage(scores).map((s) => [s.name, s.reasons.join('; ')]));
  assert.equal(scores.linter.useful, 0);
  assert.equal(scores.scout.useful, 2);
  assert.match(suspects.linter, /wording/);
  assert.match(suspects.idle, /without raising/);
  assert.equal(suspects.scout, undefined);
});

test('grade helpers measure the template sections, the criteria and a bounded score', () => {
  const template = '# Plan\n\n## Context\n\n## Objective\n\n## Acceptance criteria\n';
  const plan = '# Plan\n\n## Context\n\n## Acceptance criteria\n\n### AC1 - a\n\n### AC2 - b\n';
  assert.equal(Math.round(sectionCoverage(template, plan) * 100), 67);
  assert.equal(countCriteria(plan), 2);
  const perfect = { criteria: { reference_total: 4, covered: 4 }, decisions: { total: 2, respected: 2 }, escapes: { total: 0, prevented: 0 }, invented_scope: 0, wrong_constraints: 0, executable: 5 };
  assert.equal(composite(perfect), 100);
  assert.equal(composite({ ...perfect, criteria: { reference_total: 4, covered: 2 }, executable: 3, invented_scope: 1 }), 65.5);
  assert.equal(composite({ ...perfect, criteria: { reference_total: 4, covered: 0 }, decisions: { total: 2, respected: 0 }, executable: 1, wrong_constraints: 9 }), 0);
  assert.equal(composite({ ...perfect, wrong_constraints: 30 }), 80);
  const det = deterministic({ status: 'gate', wall_ms: 90000, cost_usd: 2, usage_by_agent: { root: { input: 1, cache_write: 2, cache_read: 50, output: 3 } }, questions: [{ grounded: true }, { grounded: false }], metrics: { gates: { 'plan-analyzer': { rounds_max: 3, rejected: 2 } } } }, plan, template);
  assert.deepEqual([det.wall_min, det.tokens_uncached, det.questions, det.questions_ungrounded, det.plan_analyzer.rounds, det.feature_refiner.rounds], [1.5, 6, 2, 1, 3, 0]);
});

test('profileStats pairs each setup with the full flow of the same case and measures the noise', () => {
  const g = (profile, score) => ({ kind: 'candidate', profile, score, deterministic: { wall_min: 10, cost_usd: 1, questions: 2 } });
  const stats = profileStats([
    { grades: [g('full', 70), g('full', 80), g('solo', 60), g('without:x', 76)] },
    { grades: [g('full', 50), g('solo', 52)] },
    { split: true, grades: [g('full', 10), g('solo', 90)] },
    { grades: [{ ...g('full', 5), sliced: true }, g('full', 60), g('full', 60), g('solo', 60)] },
  ]);
  assert.equal(stats.noise, 5);
  assert.equal(stats.profiles.full.cases, 3);
  assert.equal(stats.profiles.full.sliced, 1);
  assert.equal(stats.profiles.solo.delta, (60 - 75 + 52 - 50 + 0) / 3);
  assert.equal(stats.profiles['without:x'].delta, 1);
});

test('verdict follows the ablation first and the findings when there is none', () => {
  assert.equal(verdict({ delta: -12, noise: 5 }).verdict, 'keep');
  assert.equal(verdict({ delta: 8, noise: 5 }).verdict, 'cut');
  assert.equal(verdict({ delta: 1, noise: 5, findings: { points: 10, useful: 7 } }).verdict, 'make on demand');
  assert.equal(verdict({ delta: 1, noise: 5, findings: { points: 10, useful: 1 } }).verdict, 'cut');
  assert.equal(verdict({ findings: { points: 10, useful: 5, unique: 3 }, mergeInto: 'scout' }).verdict, 'merge into scout');
  assert.equal(verdict({ findings: { points: 10, useful: 1, unique: 9, wording_only_rounds: 0 } }).verdict, 'cut candidate');
  assert.equal(verdict({ findings: { points: 10, useful: 6, unique: 9, wording_only_rounds: 0 } }).verdict, 'keep');
  assert.deepEqual(duplicateTargets([{ points: [{ owner: 'a', duplicate_of: 'b' }, { owner: 'a', duplicate_of: 'b' }, { owner: 'a', duplicate_of: 'c' }, { owner: 'c', duplicate_of: null }] }]), { a: 'b' });
});

test('matchCall replays the recorded answer for the same request, then by value, then by tool', () => {
  const calls = [
    { tool: 'mcp__tracker__get_issue', input: { id: 'DEMO-1' }, output: 'issue one' },
    { tool: 'mcp__tracker__get_issue', input: { id: 'DEMO-2', expand: true }, output: 'issue two' },
  ];
  assert.equal(matchCall(calls, 'mcp__tracker__get_issue', { expand: true, id: 'DEMO-2' }), 'issue two');
  assert.equal(matchCall(calls, 'mcp__tracker__get_issue', { id: 'demo-2' }), 'issue two');
  assert.equal(matchCall(calls, 'mcp__tracker__get_issue', { id: 'DEMO-9' }), 'issue one');
  assert.equal(matchCall(calls, 'mcp__tracker__list_comments', { id: 'DEMO-1' }), NO_RECORD);
  assert.equal(stableJson({ b: 1, a: [2, { d: 1, c: 0 }] }), '{"a":[2,{"c":0,"d":1}],"b":1}');
});

test('case helpers read the first real prompt, the task manager calls and the planning answers', () => {
  const lines = [
    { type: 'user', message: { content: '<command-name>/clear</command-name>' } },
    { type: 'user', isMeta: true, message: { content: 'meta' } },
    { type: 'user', message: { content: [{ type: 'text', text: 'Add a dark mode toggle' }] } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'mcp__linear__get_issue', input: { id: 'DEMO-1' } }, { type: 'tool_use', id: 't2', name: 'Read', input: {} }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'the issue' }] }] } },
  ];
  assert.equal(firstUserPrompt(lines), 'Add a dark mode toggle');
  const calls = taskManagerCalls(lines);
  assert.deepEqual(calls, [{ tool: 'mcp__linear__get_issue', input: { id: 'DEMO-1' }, output: 'the issue' }]);
  assert.equal(dedupeCalls([...calls, ...calls]).length, 1);
  const events = [
    { ts: at(1), event: 'dispatch', child: 'feature-refiner' },
    { ts: at(2), event: 'user_prompt', kind: 'question_answer', prompt: '{"Q1":"yes"}' },
    { ts: at(3), event: 'user_prompt', kind: 'correction', prompt: '<agent-message from="x">' },
    { ts: at(4), event: 'dispatch', child: 'engineer' },
    { ts: at(5), event: 'user_prompt', kind: 'correction', prompt: 'later fix' },
  ];
  assert.deepEqual(planningAnswers(events).answers, [{ kind: 'question_answer', stage: 'feature-refiner', text: '{"Q1":"yes"}' }]);
  assert.equal(degrade('# P\n\n## A\na\n## B\nb\n## C\nc\n## D\nd'), '# P\n\n## A\na\n## C\nc');
});

test('the simulated user falls back to the recommended option', () => {
  const q = { question: 'Which?', options: [{ label: 'One' }, { label: 'Two (Recommended)' }] };
  assert.equal(fallbackAnswer(q), 'Two (Recommended)');
  assert.deepEqual(toUpdatedInput({ questions: [q, { question: 'Other?', options: [{ label: 'X' }] }] }, [{ question: 'Which?', answer: 'One' }]).answers, { 'Which?': 'One', 'Other?': 'X' });
});

test('the guard refuses every path outside the sandbox, in tool fields and in shell commands', () => {
  const options = { allowed: ['/var/folders/xy/T/builder-eval-1'], home: '/Users/someone', blocked: ['/srv/org/product'] };
  assert.deepEqual(offendingPaths('Read', { file_path: '/var/folders/xy/T/builder-eval-1/builder/agents/root.md' }, options), []);
  assert.deepEqual(offendingPaths('Write', { file_path: '/Users/someone/Documents/org/product/a.ts' }, options), ['/Users/someone/Documents/org/product/a.ts']);
  assert.deepEqual(offendingPaths('Bash', { command: 'cd ~/Documents && ls; cat "/srv/org/product/x" | head' }, options), ['/Users/someone/Documents', '/srv/org/product/x']);
  assert.deepEqual(offendingPaths('Bash', { command: 'git -C /var/folders/xy/T/builder-eval-1/product log 2>/dev/null | grep x > /tmp/out.txt' }, options), []);
  assert.deepEqual(offendingPaths('Grep', { pattern: 'x', path: '/Users/other/code' }, options), ['/Users/other/code']);
  assert.deepEqual(offendingPaths('Glob', { pattern: '/Users/someone/**/*.md' }, options), ['/Users/someone']);
  assert.deepEqual(offendingPaths('Bash', { command: 'npx vitest run src/a.test.ts' }, options), []);
});

test('a replay works on a copy of the repository and never on the original', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'builder-evals-copy-')));
  const original = path.join(root, 'product');
  const g = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' }).trim();
  fs.mkdirSync(original);
  g(original, 'init', '-q', '-b', 'main');
  g(original, 'config', 'user.email', 'dev@example.com');
  g(original, 'config', 'user.name', 'Dev');
  fs.writeFileSync(path.join(original, 'a.txt'), 'one');
  g(original, 'add', '.');
  execFileSync('git', ['-C', original, 'commit', '-qm', 'first'], { env: { ...process.env, GIT_COMMITTER_DATE: '2030-01-01T00:00:00Z' } });
  const pinned = g(original, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(original, 'a.txt'), 'two');
  execFileSync('git', ['-C', original, 'commit', '-qam', 'later'], { env: { ...process.env, GIT_COMMITTER_DATE: '2030-06-01T00:00:00Z' } });
  g(original, 'branch', 'feat/future');
  fs.writeFileSync(path.join(original, 'wip.txt'), 'uncommitted');
  const before = g(original, 'for-each-ref', '--format=%(refname) %(objectname)');

  const caseDir = path.join(root, 'case');
  copyRepo(original, path.join(caseDir, 'repos', 'product.git'));
  const commit = commitAt(path.join(caseDir, 'repos', 'product.git'), 'main', '2030-03-01T00:00:00Z');
  assert.equal(commit.sha, pinned);

  const builder = path.join(root, 'builder');
  fs.mkdirSync(builder);
  g(builder, 'init', '-q', '-b', 'main');
  execFileSync('git', ['-C', builder, 'commit', '-q', '--allow-empty', '-m', 'init'], { env: { ...process.env, GIT_AUTHOR_NAME: 'Dev', GIT_AUTHOR_EMAIL: 'dev@example.com', GIT_COMMITTER_NAME: 'Dev', GIT_COMMITTER_EMAIL: 'dev@example.com' } });

  const sandbox = createSandbox({ label: 'test', builderRepo: builder, repos: [{ name: 'product', target: 'main', copy: 'repos/product.git', commit }], caseDir });
  const dir = path.join(sandbox.org, 'product');
  assert.equal(g(dir, 'rev-parse', 'HEAD'), pinned);
  assert.deepEqual(g(dir, 'for-each-ref', '--format=%(refname)').split('\n').sort(), ['refs/heads/main', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main']);
  assert.equal(g(dir, 'remote', 'get-url', 'origin'), dir);
  assert.ok(!fs.existsSync(path.join(dir, '.git', 'objects', 'info', 'alternates')));
  assert.ok(!fs.existsSync(path.join(dir, 'wip.txt')));
  fs.writeFileSync(path.join(dir, 'a.txt'), 'changed in the sandbox');
  assert.equal(fs.readFileSync(path.join(original, 'a.txt'), 'utf8'), 'two');
  assert.equal(g(original, 'for-each-ref', '--format=%(refname) %(objectname)'), before);
  assert.equal(g(original, 'status', '--porcelain'), '?? wip.txt');
  fs.rmSync(sandbox.org, { recursive: true, force: true });
  fs.rmSync(root, { recursive: true, force: true });
});

test('a replay that split a task delivered whole is told apart by its slice runs', () => {
  assert.equal(slicedRuns(['TASK-1', 'TASK-1.01-first-part']), true);
  assert.equal(slicedRuns(['TASK-1']), false);
});
