# Builder

**From a task in your task manager to draft pull requests, with an agent graph that follows your repositories' rules, not its own.**

Builder is a harness for coding agents. Give it a task ID: it plans the work with you, implements it with TDD, reviews it, audits its security, tests it in the running application and opens one draft PR per repository involved. It stops to ask only when a decision is genuinely yours.

## Objective

Ship product work with minimal human intervention, without lowering the bar. Every step is a gate validated by the next one, every verdict comes with evidence, and nothing reaches your repositories except draft pull requests that you review and merge.

## Philosophy

- **Your repository is the source of truth.** Builder brings no language, framework or architecture rules. It learns each project from its ADRs, then the pattern of its latest merged PRs, then its existing code.
- **Generic agents, single responsibilities.** It has no agent per stack. A few Leaders orchestrate 34 small Executors, and each Executor does exactly one thing.
- **Gates over trust.**
  - The plan is questioned until it is unambiguous, and approved by you before any code.
  - Review, security and tests must each approve, with evidence.
  - Hooks enforce the graph and the git rules: no rebase, no force push, no merge, draft PRs only.
- **Ask only when it matters.** You are called for the plan, for questions only you can answer, a manual login, a real secret, or a stage that keeps failing.
- **It improves itself in the open.** At the end of every task, an agent reads the run and your corrections and proposes changes to the Builder as a pull request.
- **Invisible in your history.** Commits and PRs never mention the harness or the model, and never carry AI attribution.

## Agent flow

Each layer talks only to the layer directly below it and returns only to the layer directly above. Returns between stages always go through Root.

<!-- agent-flow:start -->

```mermaid
flowchart TB
  user(["You"])
  root(["Root<br/>talks to you, drives the flow"])
  user <--> root
  feature_refiner["1. Feature refiner"]
  feature_refiner_x["Task analyzer<br/>US analyzer<br/>Code explorer<br/>Pattern reader<br/>Architect<br/>Gap analyzer<br/>Test planner<br/>Plan writer"]
  feature_refiner --- feature_refiner_x
  plan_analyzer["2. Plan analyzer"]
  plan_analyzer_x["Context validator<br/>Ambiguity hunter<br/>Criteria validator<br/>Test scenario validator"]
  plan_analyzer --- plan_analyzer_x
  engineer["3. Engineer"]
  engineer_x["Test writer<br/>Coder<br/>Coder simplifier<br/>Documenter"]
  engineer --- engineer_x
  reviewer["4. Reviewer"]
  reviewer_x["Tests validator<br/>Pattern validator<br/>ADRs validator<br/>Performance validator<br/>Documentation validator<br/>Accessibility validator<br/>Semantic validator"]
  reviewer --- reviewer_x
  security_auditor["5. Security auditor"]
  security_auditor_x["Access controller<br/>Secret hunter<br/>Dependency analyzer<br/>Vulnerability hunter"]
  security_auditor --- security_auditor_x
  tester["6. Tester"]
  tester_x["Test runner<br/>Test executor<br/>Task validator"]
  tester --- tester_x
  task_finisher["7. Task finisher"]
  task_finisher_x["Committer<br/>PR opener<br/>Conflict resolver<br/>Comment analyzer"]
  task_finisher --- task_finisher_x
  root ==> feature_refiner
  feature_refiner --> plan_analyzer
  plan_analyzer -->|"you approve the plan"| engineer
  engineer --> reviewer
  reviewer --> security_auditor
  security_auditor --> tester
  tester --> task_finisher
  plan_analyzer -.->|"return"| feature_refiner
  reviewer -.->|"return"| engineer
  security_auditor -.->|"return"| engineer
  tester -.->|"return"| engineer
  task_finisher -.->|"return"| engineer
  harness_improver["Harness improver<br/>proposes improvements as PRs"]
  root -.->|"end of every task"| harness_improver
  classDef executors fill:#f8f9fa,stroke:#adb5bd,color:#495057,font-size:12px
  style feature_refiner fill:#0c8599,color:#fff,stroke:#0c8599
  class feature_refiner_x executors
  style plan_analyzer fill:#c2255c,color:#fff,stroke:#c2255c
  class plan_analyzer_x executors
  style engineer fill:#2f9e44,color:#fff,stroke:#2f9e44
  class engineer_x executors
  style reviewer fill:#e03131,color:#fff,stroke:#e03131
  class reviewer_x executors
  style security_auditor fill:#f08c00,color:#fff,stroke:#f08c00
  class security_auditor_x executors
  style tester fill:#6741d9,color:#fff,stroke:#6741d9
  class tester_x executors
  style task_finisher fill:#9c36b5,color:#fff,stroke:#9c36b5
  class task_finisher_x executors
  style root fill:#1e1e1e,color:#fff,stroke:#1e1e1e
```

<!-- agent-flow:end -->

The detailed diagram of each stage is in [`docs/design/flow.md`](docs/design/flow.md), and the full design board is in [`docs/design/board.md`](docs/design/board.md).

**Skills** shared by the agents:

| Skill | Used by | In short |
|-------|---------|----------|
| `prompt-engineering` | Root and every Leader | Turns what the orchestrator knows into a self-contained, scoped and verifiable job for the next agent. |
| `atomic-commits` | Committer, Conflict resolver, Harness improver, builder-config | Small commits split by responsibility, in Conventional Commits, in English, never attributed to the harness. |
| `accessibility` | Accessibility validator, Test executor | WCAG 2.2 AA (or what the ADR requires) and screen reader practice, on web and mobile. |
| `browser-testing` | Test executor, Tester | Starts the application, logs in (asking you when needed) and walks every criterion as a real user, with evidence. |

## Getting started

**You need:**

- [Claude Code](https://docs.claude.com/en/docs/claude-code), logged in. Cursor, Codex and OpenCode can import the agents too.
- Node.js 20 or later, with `npx`.
- git and your git provider's CLI (`gh`, `glab` or `az`), logged in.
- Access to Jira or Linear.
- Docker, if your projects run with it.

**Your product repositories need:**
- ADRs, including the build, test and lint commands;
- tests;
- a testing manual: how to run the app locally, test users and data;
- ideally CI, pre-commit hooks and a PR template.

**Run it:**

```bash
cd ~/org                                    # the folder with your product repositories
git clone https://github.com/figueiroedu/builder.git
cd builder && claude                        # the session starts as Root
> PROJ-123                                  # a task ID or link
```

On the first run, approve the MCP servers and log in to your task manager with `/mcp`. The full guide is in [`docs/usage.md`](docs/usage.md). It covers organization setup, what each repository needs, what you are asked and when, where every file goes, what to do after the PR, other tools, hooks and troubleshooting.

## Contributing

Contributions are welcome: new skills, better agent prompts, more tool adapters, fixes to the hooks, or a report of how the Builder behaved on your stack. Open an issue to discuss a larger change, or send a pull request directly. [`CONTRIBUTING.md`](CONTRIBUTING.md) explains how to work on the harness and validate your change.

## License

[MIT](LICENSE). `skills/skill-creator` is third-party and keeps its own Apache 2.0 license.
