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
  root(["Root<br/>talks to you and drives the flow"])
  user <--> root
  subgraph task_splitter_stage["1. Task splitter"]
    direction TB
    task_splitter(["Task splitter"])
    scope_mapper["Scope mapper"]
    slicer["Slicer"]
    slice_validator["Slice validator"]
    task_splitter --> scope_mapper
    scope_mapper --> slicer
    slicer --> slice_validator
  end
  subgraph feature_refiner_stage["2. Feature refiner"]
    direction TB
    feature_refiner(["Feature refiner"])
    task_analyzer["Task analyzer"]
    us_analyzer["US analyzer"]
    code_explorer["Code explorer"]
    pattern_reader["Pattern reader"]
    architect["Architect"]
    gap_analyzer["Gap analyzer"]
    test_planner["Test planner"]
    plan_writer["Plan writer"]
    feature_refiner --> task_analyzer
    feature_refiner --> us_analyzer
    task_analyzer --> code_explorer
    us_analyzer --> pattern_reader
    code_explorer --> architect
    pattern_reader --> architect
    architect --> gap_analyzer
    gap_analyzer --> test_planner
    test_planner --> plan_writer
    gap_analyzer -. return .-> task_analyzer
    plan_writer -. return .-> gap_analyzer
  end
  subgraph plan_analyzer_stage["3. Plan analyzer"]
    direction TB
    plan_analyzer(["Plan analyzer"])
    context_validator["Context validator"]
    ambiguity_hunter["Ambiguity hunter"]
    criteria_validator["Criteria validator"]
    test_scenario_validator["Test scenario validator"]
    plan_analyzer --> context_validator
    plan_analyzer --> ambiguity_hunter
    plan_analyzer --> criteria_validator
    plan_analyzer --> test_scenario_validator
  end
  subgraph engineer_stage["4. Engineer"]
    direction TB
    engineer(["Engineer"])
    test_writer["Test writer"]
    coder["Coder"]
    coder_simplifier["Coder simplifier"]
    documenter["Documenter"]
    engineer --> test_writer
    test_writer --> coder
    coder --> coder_simplifier
    coder_simplifier --> documenter
  end
  subgraph reviewer_stage["5. Reviewer"]
    direction TB
    reviewer(["Reviewer"])
    tests_validator["Tests validator"]
    pattern_validator["Pattern validator"]
    adrs_validator["ADRs validator"]
    performance_validator["Performance validator"]
    documentation_validator["Documentation validator"]
    accessibility_validator["Accessibility validator"]
    semantic_validator["Semantic validator"]
    reviewer --> tests_validator
    reviewer --> pattern_validator
    reviewer --> adrs_validator
    reviewer --> performance_validator
    reviewer --> documentation_validator
    reviewer --> accessibility_validator
    reviewer --> semantic_validator
  end
  subgraph security_auditor_stage["6. Security auditor"]
    direction TB
    security_auditor(["Security auditor"])
    access_controller["Access controller"]
    secret_hunter["Secret hunter"]
    dependency_analyzer["Dependency analyzer"]
    vulnerability_hunter["Vulnerability hunter"]
    security_auditor --> access_controller
    security_auditor --> secret_hunter
    security_auditor --> dependency_analyzer
    security_auditor --> vulnerability_hunter
  end
  subgraph tester_stage["7. Tester"]
    direction TB
    tester(["Tester"])
    test_runner["Test runner"]
    test_executor["Test executor"]
    task_validator["Task validator"]
    tester --> test_runner
    tester --> test_executor
    tester --> task_validator
  end
  subgraph task_finisher_stage["8. Task finisher"]
    direction TB
    task_finisher(["Task finisher"])
    committer["Committer"]
    pr_opener["PR opener"]
    conflict_resolver["Conflict resolver"]
    comment_analyzer["Comment analyzer"]
    task_finisher --> committer
    task_finisher -. on demand .-> comment_analyzer
    committer --> pr_opener
    pr_opener --> conflict_resolver
  end
  root ==> task_splitter
  task_splitter_stage --> feature_refiner_stage
  feature_refiner_stage --> plan_analyzer_stage
  plan_analyzer_stage -->|"you approve the plan"| engineer_stage
  engineer_stage --> reviewer_stage
  reviewer_stage --> security_auditor_stage
  security_auditor_stage --> tester_stage
  tester_stage --> task_finisher_stage
  feature_refiner -. "return via Root" .-> task_splitter
  plan_analyzer -. "return via Root" .-> feature_refiner
  reviewer -. "return via Root" .-> engineer
  security_auditor -. "return via Root" .-> engineer
  tester -. "return via Root" .-> engineer
  task_finisher -. "return via Root" .-> engineer
  harness_improver["Harness improver<br/>proposes improvements as PRs"]
  root -. "end of every task" .-> harness_improver
  style root fill:#1e1e1e,color:#fff,stroke:#1e1e1e
  style task_splitter fill:#0c8599,color:#fff,stroke:#0c8599
  style task_splitter_stage stroke:#0c8599,stroke-width:2px
  style feature_refiner fill:#0c8599,color:#fff,stroke:#0c8599
  style feature_refiner_stage stroke:#0c8599,stroke-width:2px
  style plan_analyzer fill:#c2255c,color:#fff,stroke:#c2255c
  style plan_analyzer_stage stroke:#c2255c,stroke-width:2px
  style engineer fill:#2f9e44,color:#fff,stroke:#2f9e44
  style engineer_stage stroke:#2f9e44,stroke-width:2px
  style reviewer fill:#e03131,color:#fff,stroke:#e03131
  style reviewer_stage stroke:#e03131,stroke-width:2px
  style security_auditor fill:#f08c00,color:#fff,stroke:#f08c00
  style security_auditor_stage stroke:#f08c00,stroke-width:2px
  style tester fill:#6741d9,color:#fff,stroke:#6741d9
  style tester_stage stroke:#6741d9,stroke-width:2px
  style task_finisher fill:#9c36b5,color:#fff,stroke:#9c36b5
  style task_finisher_stage stroke:#9c36b5,stroke-width:2px
```

| Stage | Executors, in order (`+` = in parallel) | Returns to |
|-------|------------------------------------------|------------|
| 1. Task splitter | Scope mapper → Slicer → Slice validator | — |
| 2. Feature refiner | Task analyzer + US analyzer → Code explorer + Pattern reader → Architect → Gap analyzer → Test planner → Plan writer → Gap analyzer (pre-check) | — |
| 3. Plan analyzer | Context validator + Ambiguity hunter + Criteria validator + Test scenario validator | Feature refiner |
| 4. Engineer | Test writer → Coder → Coder simplifier → Documenter (one Engineer per repository) | — |
| 5. Reviewer | Tests validator + Pattern validator + ADRs validator + Performance validator + Documentation validator + Accessibility validator + Semantic validator | Engineer |
| 6. Security auditor | Access controller + Secret hunter + Dependency analyzer + Vulnerability hunter | Engineer |
| 7. Tester | Test runner + Test executor → Task validator | Engineer |
| 8. Task finisher | Committer → PR opener → Conflict resolver; on demand: Comment analyzer | Engineer |

Solid arrows move the flow forward. Dashed arrows are returns, the Gap analyzer's pre-check loop, or calls that only happen on demand. The Engineer stage runs once per repository involved, and every other stage covers every repository.

<!-- agent-flow:end -->

The detailed diagram of each stage is in [`docs/design/flow.md`](docs/design/flow.md), and the full design board is in [`docs/design/board.md`](docs/design/board.md).

**Skills** shared by the agents:

| Skill | Used by | In short |
|-------|---------|----------|
| `prompt-engineering` | Root and every Leader | Turns what the orchestrator knows into a self-contained, scoped and verifiable job for the next agent. |
| `atomic-commits` | Committer, Conflict resolver, Harness improver, builder-config | Small commits split by responsibility, in Conventional Commits, in English, never attributed to the harness. |
| `accessibility` | Accessibility validator, Test executor | WCAG 2.2 AA (or what the ADR requires) and screen reader practice, on web and mobile. |
| `browser-testing` | Test executor, Tester | Starts the application, logs in (asking you when needed) and walks every criterion as a real user, with evidence. |
| `pr-evidence` | PR opener | Attaches screenshots and recordings to the pull request through your signed-in browser (Claude in Chrome), never committing them. |

## Getting started

**You need:**

- [Claude Code](https://docs.claude.com/en/docs/claude-code), logged in. Cursor, Codex and OpenCode can import the agents too.
- Node.js 20 or later, with `npx`.
- git and your git provider's CLI (`gh`, `glab` or `az`), logged in.
- Access to Jira or Linear.
- Docker, if your projects run with it.
- The Claude in Chrome extension, connected to the session (`claude --chrome`, or `/chrome`) and with Chrome signed in to your git provider, to attach screenshots and recordings to pull requests. Without it, the flow stops and asks you; evidence files are never committed.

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

On the first run, approve the MCP servers and log in to your task manager with `/mcp`. To watch the run live in Claude Code, install the flow panel and type `/flow` (see [the flow panel](docs/usage.md#the-flow-panel)). The full guide is in [`docs/usage.md`](docs/usage.md). It covers organization setup, what each repository needs, what you are asked and when, where every file goes, the flow panel, what to do after the PR, other tools, hooks and troubleshooting. To measure which agents earn their place, see [`docs/evals.md`](docs/evals.md).

## Contributing

Contributions are welcome: new skills, better agent prompts, more tool adapters, fixes to the hooks, or a report of how the Builder behaved on your stack. Open an issue to discuss a larger change, or send a pull request directly. [`CONTRIBUTING.md`](CONTRIBUTING.md) explains how to work on the harness and validate your change.

## License

[MIT](LICENSE). `skills/skill-creator` is third-party and keeps its own Apache 2.0 license.
