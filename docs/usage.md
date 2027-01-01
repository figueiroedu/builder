# Using the Builder

The complete guide to running the Builder in an organization. The [README](../README.md) has the short version.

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

To attach screenshots and recordings to the pull request, the PR opener uses Claude in Chrome with your browser signed in to the git provider: install the Claude in Chrome extension, keep it connected and start the session with Chrome enabled (`claude --chrome`, or `/chrome` in a running session). Without it, the flow stops and asks you instead of leaving the evidence off.

Keep the server names in `.mcp.json` as they are: agent tool lists refer to them (for example `mcp__playwright__browser_navigate`). If you disable a server in `.claude/settings.local.json`, the agents that need it lose those tools. The lists also name each server's tools one by one, so the read-only agents never get a write tool: when a server renames its tools, the agents that list the old names lose them without an error, and the lists must be updated to the new names.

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

Root runs the stages in order. The first one, the Task splitter, looks at the whole task and decides whether it ships as one delivery or as slices: small end-to-end deliveries that each work alone (with a `00-setup` slice only when several slices share a foundation). A split task runs the whole flow once per slice, one after the other, each slice in its own run `runs/<task>.<slice>/`, and each slice's draft PR is stacked on the previous slice's branch, so the stack merges in order.

You are asked only when the flow cannot decide for you:

- the Task splitter's or the Feature refiner's questions, all in one round, with options and a suggestion;
- the plan, to approve or refuse. For a split task you approve once: the first slice's plan, shown with the whole breakdown. Later slices go ahead on their own when the Plan Analyzer approves them with no open points, inside the slice's scope;
- something only you can provide for the tests (a credential, a test account): the plan approval lists it with the place where it goes, and Root asks again before the testing stage only if it is missing;
- a gate's question about a case the plan does not settle. A fix you choose that moves no acceptance criterion and departs from no ADR goes straight to the Engineer as a scope amendment;
- a manual login (and 2FA) in the browser window the Test executor left open, when the testing manual has no test credentials;
- a real secret found in the change (you must revoke it);
- a new comment on the task that changes what was agreed;
- a doubt while resolving conflicts with the target branch;
- the browser could not attach the evidence to the pull request (Claude in Chrome not connected, or not signed in to the provider): connect it and say it is ready, or choose to leave the evidence off;
- a review loop that stopped making progress: the same finding came back after 2 fix attempts, or a stage rejected 8 times since you last entered (each prompt or answer of yours resets both). A rejection with new findings never calls you;
- the plan's open points: from the third round of a planning cycle on (a cycle restarts when you refuse the plan or it proves unviable), the Plan Analyzer stops rejecting and lists what is still open, and you decide on each while approving the plan.

When the flow ends you get:

- one **draft PR** per repository (per slice, stacked, when the task was split), never merged and never marked ready for review;
- `runs/<task>/report.md`, a short summary of the run (for a split task, one line per slice, with each slice's own report in its run);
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
| `<repo>/specs/<task>/evidence/` | The Tester's evidence. Never committed, not even as a copy outside `specs/`; it reaches the pull request only as an upload through the browser. |
| Task worktrees | One per repository, created by the Engineer (by Root for the Builder itself), listed in `report.md`. |

`runs/` is local and outside git. After a PR is merged, remove its worktrees with `git worktree remove <path>`.

## The flow panel

In Claude Code, the flow panel draws the graph of what is running beside the chat and updates every two seconds. A row at the top shows every stage of the pipeline with its state. Below it, the graph goes from Root to the active Leader and down through its steps, like the agent flow in the README: one card per run of an agent, with its name, its state and its time. Executors that run in parallel sit side by side in the same step, and an Executor that ran twice shows two cards. A card is waiting, running (with its elapsed time), done (with how long it took), skipped (with the reason from the Leader's result) or not run (a later step started without it). The Leader's card shows its round and verdict, with the reason below it when rejected or blocked. The header shows the task, the current stage and whether the run is waiting for you. Every agent has its own color, and every state also has a symbol or a word. The cards fit as many per row as the panel's width allows; drag the panel wider to see more side by side.

It is a Claude Code mod in `mods/flow-panel/`, listed by the repository's marketplace file (`.claude-plugin/marketplace.json`). Install it once from the Builder folder:

```bash
claude plugin marketplace add ./
claude plugin install flow-panel@builder
```

Claude Code reads it from `mods/flow-panel/` itself, so a `git pull` followed by `/reload-plugins` in an open session is enough to update it. To try it without installing, start the session with `claude --plugin-dir mods/flow-panel`.

Type `/flow` to open the panel and `/flow` again to close it. It never opens by itself. Outside a run, and in the maintenance session, it says there is no active run.

The panel only reads `harness/flow.json`, `runs/.active` and the active run's `state.json` and `events.jsonl`. It never calls the model, dispatches an agent or writes anything. Codex, Cursor and OpenCode have no equivalent.

## After the PR

- **PR comments.** Tell Root that the PR has comments; it never looks for them on its own. It reopens the run and evaluates each comment. Once you confirm, it resumes from the Engineer with an adjustment spec and updates the same PR. When you ask for the comments to be answered, each thread gets one reply, checked against the pushed code before it is posted; no thread is resolved unless you ask.
- **A change after the PR.** Ask Root for it in the same session. A change you name exactly, that moves no criterion, design or ADR, goes straight to the Engineer. So does a change you dictate file by file with its verification, even when it moves the design, as long as it moves no acceptance criterion and departs from no ADR; it is kept as a scope amendment that prevails over the plan where they differ. Anything else returns to planning as an adjustment plan over the delivered code, with its own adjustment spec next to the delivered one, and comes back to you for approval before the Engineer. A push or a description update you held back, with no file to change and no new evidence, goes only to the Task finisher. Any change to a file still passes the Reviewer, Security Auditor and Tester: if you ask that one of them not run, Root says so when it routes the change, and each gate runs only the checks the change can reach.
- **A paused run.** When Root is waiting for you, the run stays active in `runs/.active`. A new session shows its state and asks whether to continue or close it.
- **Abandoning a run.** Tell Root to close it, or empty `runs/.active`.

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
- the git rules: no rebase, no force push, no merge, no ready-for-review, no staging `specs/`, no commit of a copy of an evidence file, no staging and committing in one command where the staged files must be checked, no attribution or harness mention in messages, no push to the target branch;
- path limits per agent;
- edit-tools only for the writing Executors (`shell_writes` in `harness/flow.json`): their in-place edits, redirections, `tee` and scripts that write files are refused unless the target is a temporary file outside any repository;
- the Leader result block;
- the Root stop guard;
- the run log.

`enforce-git` and `enforce-graph` fail closed: if they crash during an active run, the action is blocked and logged.

Writes made through Bash are not path-guarded; for the writing Executors they are refused instead, from a reading of the command that catches the usual forms, not every possible one. Codex and Cursor do not say which agent made a tool call. There the rules that depend on the caller are not enforced: who may touch git, who may write specs, which Leader may call which Executor. Everything else still holds.

The hooks are wired in `.claude/settings.json` (`hooks`), `.cursor/hooks.json` and `.codex/hooks.json` (Codex runs them in trusted projects). Outside an active run most guards stay silent; the always-forbidden git rules hold everywhere.

## Troubleshooting

- **A hook denied something.** The reason is in the tool result. The run's `runs/<task>/events.jsonl` has the details.
- **"runs/.active is not a valid task ID".** Rewrite it with the normalized ID that names `runs/<ID>/`.
- **An agent behaves like a generic skill.** A global skill with the same name is shadowing the Builder's.
- **The flow asks you to connect the browser before attaching evidence.** The PR opener found no Claude in Chrome tools, the extension disconnected, or the browser is not signed in to the git provider. Connect the extension (`/chrome` in the session), sign in to the provider in that Chrome profile and answer that it is ready; the flow attaches the files and leaves everything else as it was. You can also choose to leave the evidence off: the report then lists the file paths. No option ever commits the files.
- **Codex or OpenCode do not see an agent change.** Run `node scripts/sync.mjs`.
