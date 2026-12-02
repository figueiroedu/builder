# Builder

An agent graph that takes a task from your task manager to draft pull requests, with minimal human intervention.

The Builder is stack-agnostic. It brings no language, framework or architecture rules of its own: every convention comes from each repository's ADRs, then from the pattern of its latest merged PRs, then from its existing code. Instead of one agent per stack, it uses a few generic agents, each with a single responsibility.

## How it works

Three layers, each talking only to the layer directly below and returning only to the layer directly above:

- **Root**: the main thread and the only agent that talks to you. It runs on the model of your session.
- **7 Leaders** (opus): one per stage. Each validates its input, splits the work into jobs and returns a verdict with evidence.
- **34 Executors** (sonnet): single-responsibility sub-agents.

The stages, each one a gate validated by the next:

1. **Feature refiner**: turns the task into a main plan and one spec per repository, from the task manager, the ADRs and the code.
2. **Plan Analyzer**: checks the plan against the Definition of Ready. Then **you approve the plan**, and it becomes a frozen contract.
3. **Engineer** (one per repository): TDD, following the ADRs.
4. **Reviewer**: quality against the plan and the ADRs.
5. **Security Auditor**: access control, vulnerabilities, secrets and dependencies.
6. **Tester**: proves every acceptance criterion with evidence, with the suites and with the application running in the browser or an API client.
7. **Task finisher**: atomic commits, a draft PR per repository, and conflicts with the target branch.

At the end of every task, the **Harness improver** reads the run and your corrections, and proposes improvements to the Builder as a pull request on this repository.

The design board is in [`docs/design/board.md`](docs/design/board.md), and the flow is drawn in [`docs/design/flow.md`](docs/design/flow.md).

## Prerequisites

- [Claude Code](https://docs.claude.com/en/docs/claude-code), logged in. Cursor, Codex and OpenCode can import the agents too; see [Other tools](#other-tools).
- Node.js 20 or later (hooks and scripts) and `npx` (the browser MCP servers).
- git, plus your git provider's CLI, logged in with access to the product repositories: `gh`, `glab` or `az`.
- Docker, if your repositories' ADRs run the application with it.
- Access to your task manager (Jira or Linear).

## Setting it up in an organization

The Builder sits next to the product repositories, as a sibling:

```text
~/org/
  builder/          this repository
  api/              product repositories
  web/
  infra/
```

1. Clone the product repositories and the Builder into the same folder.
2. Run `claude` inside `builder/`. `.claude/settings.json` grants access to the sibling folders (`additionalDirectories: ["../"]`) and starts the session as Root.
3. On the first run, approve the MCP servers from `.mcp.json`, then log in with `/mcp`:

| Server | Used for | Login |
|--------|----------|-------|
| `atlassian` | Jira and Confluence (read) | `/mcp`, then authenticate |
| `linear` | Linear (read) | `/mcp`, then authenticate |
| `figma` | Figma designs (not used by any agent yet) | `/mcp`, then authenticate |
| `playwright` | Browser tests by the Test executor | none |
| `chrome-devtools` | Browser inspection by the Test executor | none |

Keep the server names in `.mcp.json` as they are: agent tool lists refer to them (for example `mcp__playwright__browser_navigate`). If you disable a server in `.claude/settings.local.json`, the agents that need it lose those tools.

## Preparing each product repository

The Builder learns each repository from what the repository states. Before the first task, each repository needs:

- **ADRs** covering architecture, what must and must not be done (with examples), and the workflow: branches, target branch, commits and PRs.
- **An ADR with the build, test and lint commands**, so the agents know how to validate the code.
- **Tests**: unit, integration and e2e.
- **A testing manual**: how to run the application locally, how to log in, test users and test data. Only test credentials, never production ones.
- **A PR template.** Without one, the flow writes a template and its ADR in the same PR.
- **CI** validating build, tests, lint and security, and **pre-commit hooks** validating lint and types.
- Optionally, an `AGENTS.md` that only points to the ADRs.

If a repository has no ADRs, the Feature refiner asks you whether to proceed on its code and recent PRs only, or to draft a baseline ADR that goes in the same PR.

## Running a task

```bash
cd ~/org/builder
claude
> PROJ-123
```

Give Root a task ID or link. An epic is context, not a task: Root asks for the task to deliver.

Root runs the stages in order. You are asked only when the flow cannot decide for you:

- the Feature refiner's questions, all in one round, with options and a suggestion;
- the plan, to approve or refuse;
- a manual login (and 2FA) in the browser window the Test executor left open, when the testing manual has no test credentials;
- a real secret found in the change (you must revoke it);
- a new comment on the task that changes what was agreed;
- a doubt while resolving conflicts with the target branch;
- 3 consecutive rejections of the same stage;
- the planning loop repeating the same gaps.

When the flow ends you get:

- one **draft PR** per repository, never merged and never marked ready for review;
- `runs/<task>/report.md`, a short summary of the run;
- possibly a **Harness improver PR** on this repository.

## Where things live

| Path | Content |
|------|---------|
| `runs/.active` | The task ID of the active run. Empty when no run is active. |
| `runs/<task>/plan.md` | The main plan you approved. |
| `runs/<task>/log.md`, `report.md` | The execution record and the end-of-session report. |
| `runs/<task>/state.json`, `events.jsonl` | Run state and the log of what actually ran. |
| `runs/<task>/refinement/` | Each refinement Executor's deliverable. |
| `runs/<task>/security-notes.md` | Medium and low security findings, for the PR description. |
| `runs/<task>/baseline/<repo>` | Read-only worktrees at the target branch, for comparisons. |
| `runs/<task>/worktrees/` | The Builder's own task worktree when a task targets the Builder, and the Harness improver's worktree. |
| `<repo>/specs/<task>.md` | The repository's spec, in its main checkout. Never committed (`.git/info/exclude`). |
| `<repo>/specs/<task>/evidence/` | The Tester's evidence. Never committed. |
| Task worktrees | One per repository, created by the Engineer (by Root for the Builder itself), listed in `report.md`. |

`runs/` is local and outside git. After a PR is merged, remove its worktrees with `git worktree remove <path>`.

## After the PR

- **PR comments.** Tell Root that the PR has comments; it never looks for them on its own. It reopens the run and evaluates each comment. Once you confirm, it resumes from the Engineer with an adjustment spec and updates the same PR.
- **A paused run.** When Root is waiting for you, the run stays active in `runs/.active`. A new session shows its state and asks whether to continue or close it.
- **Abandoning a run.** Tell Root to close it, or empty `runs/.active`.

## Maintaining the Builder

```bash
claude --agent builder-config
```

Use maintenance mode to change the harness: agents, hooks, skills, `harness/flow.json`, templates, scripts and docs. The flow hooks step aside in this mode. These git rules still apply: no rebase, no force push, no merge, no ready-for-review, no staging `specs/`, and no attribution lines. Maintenance mode exists in Claude Code only.

After every change, run:

```bash
node scripts/validate-harness.mjs   # agents, graph against the board, imports, hook wiring
node --test tests/hooks.test.mjs    # hook tests
node scripts/diagram.mjs            # regenerate docs/design/flow.md after changing harness/flow.json
node scripts/sync.mjs               # regenerate the Codex and OpenCode files
```

The Harness improver proposes changes only as pull requests on this repository. You merge them, or close them with the reason.

### Layout

- `agents/`: every agent definition: Root, 7 Leaders, 34 Executors, the Harness improver and builder-config.
- `hooks/core/`: the guards. `hooks/adapters/`: translate each tool's hook payload.
- `skills/`: shared skills. `commands/`: shared commands.
- `harness/flow.json`: the graph, order, parallelism, returns, limits, git rules, paths and skill map.
- `harness/contracts/`, `harness/templates/`, `harness/checklists/`: result blocks, file formats and the Definition of Ready.
- `docs/design/`: the board (`board.md`) and the generated flow diagram (`flow.md`).
- `scripts/`, `tests/`: validation, generation and hook tests.

### Skills

| Skill | Used by | What it does |
|-------|---------|--------------|
| `prompt-engineering` | Root and every Leader, before each Agent call | Writes a self-contained, scoped and verifiable job for the sub-agent. It holds the job contract. |
| `atomic-commits` | Every agent that commits (`git.commit_actors`) | Splits commits by responsibility, never by task. Conventional Commits, an English one-sentence subject, the repository's hooks always on, no attribution. |
| `accessibility` | Accessibility validator, Test executor | WCAG (2.2 AA unless an ADR says otherwise) and screen reader practice, on web and mobile. Only console messages the change introduced fail. |
| `browser-testing` | Test executor, Tester | Starts the application, handles login (manual login through Root when needed), walks every criterion as a user and records the evidence. |
| `skill-creator` | builder-config | Creating and improving skills. Third-party, Apache 2.0 (see its `LICENSE.txt`). |

`harness/flow.json` lists the agents that preload `accessibility` and `browser-testing` (`skills`) and every agent that commits (`git.commit_actors`), and the validator checks both; Root and every Leader preload `prompt-engineering`. A skill with the same name in your user scope (`~/.claude/skills/`) takes precedence over the project skill, so remove or rename such global copies.

## Other tools

The core lives at the repository root. Each tool only imports it, and nothing is installed into any tool.

| Core | Claude Code | Cursor | Codex | OpenCode |
|---|---|---|---|---|
| `agents/` | `.claude/agents` → `../agents` | reads `.claude/agents` | `.codex/agents/*.toml`, generated | `.opencode/agents/*.md`, generated |
| `skills/` | `.claude/skills` → `../skills` | reads `.claude/skills`, `.agents/skills` | `.agents/skills` → `../skills` | reads `.claude/skills`, `.agents/skills` |
| `commands/` | `.claude/commands` → `../commands` | — | — | — |
| `hooks/` | `.claude/settings.json` | `.cursor/hooks.json` | `.codex/hooks.json` (trusted projects) | not yet |

Run `node scripts/sync.mjs` after cloning, and after changing `agents/`, when you use Codex or OpenCode. The generated files are not committed. In OpenCode, Root is the default agent. In Codex, start the session and ask for the `root` agent.

## Hooks

The hooks enforce the flow during a run:
- the graph: who may call whom, and stage gates;
- the git rules: no rebase, no force push, no merge, no ready-for-review, no staging `specs/`, no attribution or harness mention in messages, no push to the target branch;
- path limits per agent;
- the Leader result block;
- the Root stop guard;
- the run log.

`enforce-git` and `enforce-graph` fail closed: if they crash during an active run, the action is blocked and logged.

Writes made through Bash are not path-guarded. Codex and Cursor do not say which agent made a tool call. There the rules that depend on the caller are not enforced: who may touch git, who may write specs, which Leader may call which Executor. Everything else still holds.

The hooks are wired in `.claude/settings.json` (`hooks`), `.cursor/hooks.json` and `.codex/hooks.json` (Codex runs them in trusted projects). Outside an active run most guards stay silent; the always-forbidden git rules hold everywhere.

## Troubleshooting

- **A hook denied something.** The reason is in the tool result. The run's `runs/<task>/events.jsonl` has the details.
- **"runs/.active is not a valid task ID".** Rewrite it with the normalized ID that names `runs/<ID>/`.
- **An agent behaves like a generic skill.** A global skill with the same name is shadowing the Builder's.
- **Codex or OpenCode do not see an agent change.** Run `node scripts/sync.mjs`.

## License

MIT, see [LICENSE](LICENSE). `skills/skill-creator` is third-party and keeps its own Apache 2.0 license.
