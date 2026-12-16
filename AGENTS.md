# Builder

Builder is an agent graph that takes a task from the task manager to draft pull requests with minimal human intervention. It is stack-agnostic: project conventions come only from the ADRs, code and latest merged PRs of each repository.

## Start

Run the `root` agent from this directory. It is the only agent that talks to the user, and it drives the whole flow.

- Claude Code: a plain `claude` session already starts as Root.
- OpenCode: Root is the default agent, after `node scripts/sync.mjs`.
- Codex: run `node scripts/sync.mjs`, then ask for the `root` agent.
- Cursor: pick the `root` agent.

Maintenance of the harness itself uses `claude --agent builder-config`, and exists in Claude Code only.

The guard hooks enforce the flow; see docs/usage.md, "Hooks". To contribute, see CONTRIBUTING.md.

## Core

The harness core lives at the root and is independent of any tool:

- `agents/`: every agent definition: Root, 7 Leaders, 34 Executors, the Harness improver and builder-config.
- `hooks/core/`: the guards. `hooks/adapters/` translate each tool's hook payload.
- `skills/`, `commands/`: shared skills and commands.
- `harness/flow.json`: the graph, order, parallelism, returns, limits and git rules.
- `harness/contracts/`, `harness/templates/`, `harness/checklists/`.
- `docs/design/board.md`: the design board. `docs/design/flow.md`: the generated flow diagram.

`.claude/`, `.codex/`, `.cursor/` and `.opencode/` only import the core. Run `node scripts/sync.mjs` to generate the formats a tool cannot read directly.

## Flow

1. task-splitter: single delivery, or ordered slices that each work alone
2. feature-refiner
3. plan-analyzer, then the user approves the plan
4. engineer (one per repository)
5. reviewer
6. security-auditor
7. tester
8. task-finisher

When the task is split, stages 2 to 8 run once per slice, in order, each slice in its own run (`runs/<task>.<slice>/`) with its draft PRs stacked on the previous slice's branches. The user approves the first slice's plan together with the breakdown; later slices go ahead without the user unless something needs them. The harness-improver is called once, after the last slice.

Each stage is a gate validated by the next one. Root, Leaders and Executors only talk to the layer directly below and only return to the layer directly above; returns between Leaders go through Root. Root calls the harness-improver at the end of every task.
