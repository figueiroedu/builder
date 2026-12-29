# Evals

The evals measure, per agent, whether it earns its place: whether it delivers without stretching the run or rejecting the flow for no reason. They measure before the harness is corrected and never change an agent. The design card is "Evals" in [`design/board.md`](design/board.md).

Everything the evals read or write about a run stays in `<checkout>/runs/.evals/`, local and outside git. Nothing from a run goes into the builder repository.

| Phase | Command | Cost |
|---|---|---|
| Metrics | `metrics.mjs` | free |
| Findings | `findings.mjs` | one judge call per round |
| Cases | `case.mjs` | free |
| Containment check | `containment-check.mjs` | a few cents |
| Ablation | `run.mjs`, then `grade.mjs` | one planning run per case, setup and trial |
| Scorecard | `report.mjs` | free |

## Setup

```bash
cd scripts/evals && npm install
```

The Agent SDK uses the Claude Code login of the machine; no API key is needed. The judges and the replays run outside any project settings, with no claude.ai connector.

## Metrics

Deterministic, from the records and the transcripts of past runs.

```bash
node scripts/evals/metrics.mjs --runs <checkout>/runs [--runs <other>/runs] --out <checkout>/runs/.evals/metrics
```

- Reads `events.jsonl` and `state.json` of every run (skipping `.evals/`, `.maintenance/` and `proposals/`).
- Joins the subagent transcripts in `~/.claude/projects/<checkout path>/` by `agent_id`. Use `--transcripts <dir>` (once per `--runs`, same order) when they live elsewhere.
- Writes `metrics.json` and `metrics.md`:
  - **Agents:** calls (dispatches), the runs where the agent appeared, own time, wall time, tokens and model. A Leader's own time leaves out the time it spent waiting for its Executors. An agent resumed after a blocked stop is measured by segments.
  - **Leaders and gates:** results by status, rounds per run (mean and max), findings per rejection, findings that survived a fix, stalls, and the times the result contract blocked the Leader.
  - **User corrections by stage:** relayed agent messages are not counted.

## Findings

A judge reads, for each round of a planning Leader or a gate, the final report of every Executor, the Leader's result, the next round's result and what the user said in between. It classifies each point raised as:
- **unique**, or a duplicate of another agent's point;
- **accepted** by the Leader;
- **substantive**, or only wording;
- **blocking**;
- **addressed** in the next round;
- **overruled**.

A second judge attributes every defect found later (Reviewer, Security Auditor, Tester, PR comments) to the planning agent that should have prevented it, or to none.

```bash
node scripts/evals/findings.mjs --runs <checkout>/runs [--run <name> ...] [--leaders a,b] [--concurrency 3] [--dry-run] --out <checkout>/runs/.evals/findings
```

- `--dry-run` only lists the rounds it would judge.
- Results are cached by input, so a second call costs nothing.
- `findings.md` gives, per agent: points raised, the share that is **useful** (unique, accepted and substantive at once), rejections it caused alone on wording, overruled points and escapes.
- It also lists the **suspects** for the ablation: agents with few useful points, agents that rejected alone on wording, and agents that ran without contributing anything.
- Since the leader result contract carries `source` on every gate finding, newer runs attribute gate findings exactly.

## Cases

A case is a real past task, packed for a replay:

```bash
node scripts/evals/case.mjs --run <checkout>/runs/<task> --out <checkout>/runs/.evals/cases/<id> [--findings <findings.json>]
```

It keeps:
- the first prompt of the task;
- every answer the task manager gave, so the replay serves the same task;
- the user's answers and corrections during planning;
- an independent copy of each repository (`repos/<name>.git`), made once with `git clone --mirror --no-hardlinks`, with the commit of its target branch when the run started;
- the approved plan as the reference;
- the calibration plans (discarded plans, if any, and a degraded copy of the reference);
- the escapes from the findings.

Extracting the case is the only moment the real checkout is read, and nothing in it is changed. Every replay is cloned from the case's copy, never from a project in progress. For a split task, the reference is the first slice's plan. A run whose repository did not exist before it cannot be replayed.

## Containment

A replay must never reach a real checkout, a real service or a local database. Two independent layers enforce it:

- **The operating system sandbox** of the Agent SDK for every shell command: writes only inside the sandbox, no reads of the user's folders or of the real checkouts, and no network.
- **A guard hook** on every tool call of every agent, Leaders and Executors included: it refuses any path outside the sandbox in a tool's fields or in a shell command. It covers the file tools, which the operating system sandbox does not.

Besides:
- each sandbox repository is cloned from the case's copy, without hard links, and keeps only the pinned target branch, so no later commit or branch is visible, and it cannot push;
- task managers are served from the case;
- the claude.ai connectors are off.

`containment-check.mjs` proves both layers with an adversarial agent and a canary file in the user's folders. `run.mjs` runs it before every replay and refuses to start when it fails. `--os-only` tests the operating system layer alone.

## Ablation

```bash
node scripts/evals/run.mjs --case <checkout>/runs/.evals/cases/<id> --profile <full|solo|without:<executor>[,<executor>]> [--trial 1] [--budget 60] [--timeout-min 240]
node scripts/evals/grade.mjs --case <checkout>/runs/.evals/cases/<id> --calibrate
node scripts/evals/grade.mjs --case <checkout>/runs/.evals/cases/<id>
```

**Profiles:**
- `full`: Root runs the real flow from the prompt up to the plan approval, where the replay stops.
- `solo`: one planner alone, with the same templates and the Definition of Ready, writes the plan and the specs.
- `without:<executor>`: the full flow, with that planning Executor refused at dispatch. Its Leader lists it as skipped and carries on.

**Testing a harness change.** `--builder-dir <worktree>` replays another copy of the Builder, uncommitted changes included, so a change can be measured before it is committed. `--label <name>` stores the results under that name instead of the profile, so they sit next to the current flow's in the scorecard.

**Limits.** A replay stops at `--budget` dollars, after `--timeout-min` minutes, or as `stalled` when no agent, user or result message arrives for `--idle-min` minutes (30 by default), such as when the connection drops. Run it again with `--force`.

**Simulated user.** Each question asked is answered from the recorded answers and corrections. A question the record cannot answer gets the recommended option and counts as an extra question to the user.

**What is stored.** Results go to `runs/.evals/results/<case>/<profile>/trial-<n>/`:
- the plan and the specs;
- the replayed run;
- every message;
- `result.json`, with status, time, cost, tokens per agent, dispatches, refused dispatches, questions and containment refusals.

**Grading.**
- The deterministic part covers time, cost, tokens, rounds and rejections per planning stage, questions, plan size, criteria and template sections.
- A judge scores each plan against the reference, blind to the setup. It checks the reference criteria covered, the recorded decisions respected and the escapes prevented, counts invented scope and wrong constraints, and rates whether an engineer could implement the plan without asking. The score goes from 0 to 100.
- The score is 40 × criteria covered + 20 × decisions respected + 15 × escapes prevented + 25 × how executable the plan is, minus 2 points per invented scope or wrong constraint, with at most 20 points taken off.
- A case whose task was split is left out of the comparison of setups: the full flow plans only the first slice, which may not be the slice the reference planned, while one planner alone plans the whole task.
- A replay that splits a task the reference delivered whole plans only its first slice. It is left out of the scores and counted per setup, because how often a setup splits is a result in itself.
- A replay has no network, so anything the original run fetched from the web (a linked design, a shared document) is missing for every setup alike. It lowers the score of every setup, not the delta between them.
- Run `--calibrate` first: the reference must score above every calibration plan, or the rubric needs work before its numbers are used.

**Triage order.**
1. Run `full` and `solo` on three or four cases, two trials each. The spread between the two `full` trials is the noise.
2. Then run `without:<executor>` only for the suspects of the findings phase.

## Scorecard

```bash
node scripts/evals/report.mjs --metrics <metrics.json> --findings <findings.json> --results <checkout>/runs/.evals/results --out <checkout>/runs/.evals/report.md
```

**Planning setups.** One line per profile: score, delta against `full`, time, cost and questions.

**Agents.** One line per Executor: cost, useful points, wording-only rejections, escapes, ablation delta and a suggested verdict.
- **keep:** the plan is worse without it, beyond the noise.
- **cut:** no measurable change without it, or a better plan without it.
- **make on demand:** no measurable change, but most of its points are useful.
- **merge into X:** most of its points repeat X.

A verdict that comes from the findings alone is marked "pending ablation". The noise has a floor of 5 points. Verdicts are suggestions for the discussion on corrections; none is applied by the evals.
