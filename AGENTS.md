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

1. feature-refiner
2. plan-analyzer, then the user approves the plan
3. engineer (one per repository)
4. reviewer
5. security-auditor
6. tester
7. task-finisher

Each stage is a gate validated by the next one. Root, Leaders and Executors only talk to the layer directly below and only return to the layer directly above; returns between Leaders go through Root. Root calls the harness-improver at the end of every task.
