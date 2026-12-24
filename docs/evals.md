# Evals

The evals measure, per agent, whether it earns its place: whether it delivers without stretching the run or rejecting the flow for no reason. They measure before the harness is corrected and never change an agent. The design card is "Evals" in [`design/board.md`](design/board.md).

Everything the evals read or write about a run stays in `<checkout>/runs/.evals/`, local and outside git. Nothing from a run goes into the builder repository.

## Setup

```bash
cd scripts/evals && npm install
```

The Agent SDK uses the Claude Code login of the machine; no API key is needed.

## Metrics

Deterministic, from the records and the transcripts of past runs. Free to run.

```bash
node scripts/evals/metrics.mjs \
  --runs <checkout>/runs [--runs <other checkout>/runs] \
  --out <checkout>/runs/.evals/metrics
```

- Reads `events.jsonl` and `state.json` of every run (skipping `.evals/`, `.maintenance/` and `proposals/`).
- Joins the subagent transcripts in `~/.claude/projects/<checkout path>/` by `agent_id`. Use `--transcripts <dir>` (once per `--runs`, same order) when they live elsewhere.
- Writes `metrics.json` and `metrics.md`:
  - **Agents:** calls (dispatches), the runs where the agent appeared, own time, wall time, tokens (input and cache write, cache read, output) and model. A Leader's own time leaves out the time it spent waiting for its Executors.
  - **Leaders and gates:** results by status, rounds per run (mean and max), findings per rejection, findings that survived a fix, stalls, and the times the result contract blocked the Leader.
  - **User corrections by stage:** relayed agent messages are not counted.

## Finding attribution

Every finding of a gate rejection names in `source` the Executor that raised it, or the Leader itself (`harness/contracts/leader-result.md`). Runs recorded before this field existed only carry the rule prefix of the finding id.

## Next phases

These are not built yet:

- **Findings:** a judge classifies each point an Executor raised, whether it is unique, accepted, substantive or only wording, addressed or overruled. It also attributes each later defect to the planning agent that should have caught it.
- **Ablation:** real past tasks are planned again in a sandbox with the Agent SDK. The runner:
  - answers the recorded user answers through `canUseTool`;
  - serves the task from an in-process MCP server with the task manager's name;
  - runs the full planning flow, one planner alone, or the flow without one suspect Executor.

  The sandbox must also override every task manager server in `.mcp.json` and turn off the claude.ai connectors, so a replay never reaches a real service.
- **Scorecard:** per agent, its cost, its value and its harm, with a suggested verdict (keep, merge, make on demand, cut).
