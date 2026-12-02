# Builder

This repository is the Builder harness: an agent graph that takes a task from the task manager to draft pull requests with minimal human intervention.

A plain `claude` session here always runs the flow as the `root` agent (set in `.claude/settings.json`; `claude --agent root` is equivalent). Entering the Builder means building something, not maintaining the Builder.

To maintain the harness itself, start the maintenance agent explicitly:

```bash
claude --agent builder-config
```

All behavior, rules and gates live in the agent definitions under `agents/` (imported through the `.claude/agents` symlink), in `harness/flow.json` and in `hooks/`. This file intentionally adds no rules of its own.

Product repositories are siblings of this one. Their ADRs, code and recent merged PRs are the only source of project conventions.
