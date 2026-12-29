# Builder

_Agent graph to ship products inside an organization_

The design board (Excalidraw), transcribed in English. It is the reference the harness is checked against: the agents follow these cards, and `scripts/validate-harness.mjs` compares the **Arrows** table with the graph in `harness/flow.json`. The drawn flow is in `flow.md`.

## Overview

### Objective

A stack-agnostic pipeline of agents that takes a task all the way to a PR with minimal human intervention (only in extreme cases).

The Builder brings no language, framework or architecture patterns of its own. It gets its context from the repository's own ADRs, which are the source of the project's conventions and decisions (if an AGENTS.md exists, it only points to the ADRs). This is how it understands the path the project wants to follow, and it uses those definitions as rules in every stage: refinement, implementation, review and testing.

Instead of keeping one agent per stack with predefined patterns (like ECC), the flow is lean: a few generic agents, each with a single responsibility, and all the specific knowledge comes from the repository. The Builder is a repository at the root of the organization, a sibling of the product repositories: every implementation goes through it, and it sees all the sibling repositories.

### Project requirements

**What the repository needs for the Builder to work:**

- Well-defined ADRs covering architecture, examples of what should and should not be done, and the workflow (branches)

- Build, test and lint commands documented in an ADR, so the agents know how to validate the code

- Tests (unit, integration and E2E)

- CI validating build, tests, lint and security

- Pre-commit validating lint and types

- A manual on how to run the tests in the project (if login is needed, the instructions, etc.)

### Flow stages

- Breakdown into slices, when the task allows it
- Refinement and planning

- Implementation

- Quality review

- Security review

- Tests

- Atomic commits

- PR opening

---

Each stage of the flow is a gate validated by the next stage, that is, it only advances if the stage currently validating approves. And this starts from the initial prompt (yes, the user's prompt must be questioned until we have the information we need, with no ambiguity and with acceptance criteria).

Each stage has a main agent and several sub-agents, each with a single, very well-defined responsibility.

Not every task is a single delivery. The first stage looks at the whole task and, when it allows it, splits it into slices: small end-to-end deliveries that each work alone (a `00-setup` slice only when several slices share a foundation that can be proven on its own). Each slice runs the whole flow, from refinement to its own draft PR, with a clean state, one after the other, and each PR is stacked on the previous slice's branch. The user approves once: the first slice's plan together with the whole breakdown.

### Orchestration layers

There are three orchestration layers. Each layer only talks to the layer directly below it and only returns results to the layer directly above it.

#### Root

Main agent, orchestrated by Claude Code. It runs on the model of the user's session.

**Does:**
- It is the only one that talks to the user (the Feature refiner's questions go through it)
- Drives the flow: decides which Leader to call and in which order
- Before a new run and when a run reopens, checks that the harness it runs from is current with the remote and, when it is behind, asks the user whether to update first
- Opens one Engineer per repository involved and decides the order when one depends on another's contract
- When the task is split, runs the slices one by one, each in its own run with a clean state, stacking each slice's branches on the previous slice's; the first slice's plan is presented with the whole breakdown, and later slices' plans go ahead without the user when the Plan Analyzer approves them with no open points inside the slice's scope
- Presents the plan validated by the Plan Analyzer to the user, to approve or refuse; if refused, returns it to the Feature refiner with the comments
- Keeps the state of the flow: current stage, attempts and what has already been produced
- Writes the execution record and, at the end of the flow, the report, in `builder/runs/<task>/`
- At the end of each task, calls the Harness improver
- Only advances when the stage's Leader returns approved, with evidence
- Handles the returns (e.g. if the Reviewer rejects, the work goes back to the Engineer with the reason)
- Calls the user when a review loop stops making progress (the same finding back after 2 fix attempts, or 8 rejections of a stage without the user), when a real secret is found, or when a new comment on the task changes what was agreed

**Does not:**
- Generate or edit code, commit or open a PR
- Judge the technical quality of the work (the role of the stage's Leader)
- Call Executors directly

#### Leaders

One per stage of the flow: Task splitter, Feature refiner, Plan Analyzer, Engineer, Reviewer, Security Auditor, Tester and Task finisher.

**Does:**
- Splits the stage's work into jobs and hands each one to the right Executor, with objective, scope and acceptance criteria
- Gathers what the Executors returned and decides: approved, rejected or blocked
- When rejecting, explains the reason objectively and says what must change
- Returns to the previous stage when the work arrives with errors or outside what was agreed

**Does not:**
- Do the final work (implement, test, document, commit): that belongs to the Executors
- Call another Leader directly: returns go through Root
- Change the scope or the criteria defined in refinement

#### Executors

Sub-agents with a single responsibility.

**Does:**
- Performs a single task, within the scope it received
- Before writing code, tests or documentation, checks whether an ADR exists on that specific topic and follows it
- Returns the result in the agreed format, with evidence (files changed, tests run, problems found)
- Warns the Leader when something is ambiguous or stuck, instead of assuming

**Does not:**
- Decide whether the flow advances or approve its own work
- Leave the received scope (e.g. the Coder does not change tests and the Secret hunter does not fix code)
- Call other agents
- Mention the harness in commits, PRs, code, documentation or comments

## Leaders

Every Leader receives from Root a job with the previous stage's deliverable, validates that deliverable before starting, and returns a status (approved, rejected or blocked), the stage's deliverable, the evidence and, when rejecting, the reason. Rejections go back through Root. A rejection is the gate working: Root calls the user only when a gate stalls (the same finding back after 2 fix attempts) or rejects 8 times since the user last entered, and then only the rework is held, never the gate. Each rejection lists its blocking findings with stable ids, so the hooks can tell a stall from new findings, and names the Executor (or the Leader) that raised each one, so the evals can tell which agents earn their place. From its second round on, the Plan Analyzer reviews only whether the earlier gaps closed and the text changed to close them; from the third round of a planning cycle on (a cycle restarts when the plan returns to planning for a reason other than its rejection: a refused plan, an open point to change, an unviable plan) it raises no new gap and approves, listing the gaps still open as open points that the user decides on when approving the plan, so planning never pauses for a rejection limit.

### Task splitter

**Scope:**

Look at the whole task once, at a coarse level, and decide whether it ships as a single delivery or as ordered slices, each one a small end-to-end delivery that works alone and runs the whole flow with its own stacked draft PR.

**Validates the input (the user's prompt, via Root):**
- The prompt identifies the task in the Task manager and the task exists (the epic, when there is one, comes in as context)
- If something is missing, returns blocked with the question for the user
- A task the Task manager tools could not read counts as missing: the question offers to sign in again or to continue with the prompt as the only task text, and the flow continues without the task only when the user says so

**Deliverable:**

The breakdown at `runs/<task>/breakdown.md`: the decision (single delivery or split) with its reason against the slicing checklist, the capability map and, when split, every slice in delivery order with its id, objective, in and out of scope, repositories, dependencies and how it proves it works alone. The user sees it with the first plan; there is no separate approval.

**Executors:**

Scope mapper, Slicer and Slice validator

**May:**
- Read the Task manager, the code and the ADRs
- Keep the task as a single delivery when the checklist says so
- Propose a setup slice when several slices depend on the same foundation and it can be proven on its own
- On a return from the Feature refiner, re-slice only the slices not yet delivered

**May not:**
- Write acceptance criteria, a plan or a spec
- Create a requirement that did not come from the task, the epic or a user answer
- Change a slice already delivered
- Create items in the Task manager

**Returns:**

Receives from the Feature refiner (a slice or a single-delivery task that holds more than one user flow, or a slice not deliverable alone)

### Feature refiner

**Scope:**

Turn the task, coming from the Task manager, into a complete and unambiguous execution plan, contextualized by the ADRs and the current code. In a split task, the unit is the slice: one plan per slice, refined just in time on the code of the earlier slices, read from a baseline worktree at the previous slice's branch that Root creates before the refinement.

**Validates the input (the user's prompt, via Root):**
- The prompt identifies the task in the Task manager and the task exists (the epic, when there is one, comes in as context)
- If something is missing, returns blocked with the question for the user
- Once the repositories involved are chosen, each one is checked for ADRs; for a repository without ADRs, the user chooses between proceeding on its code and recent PRs only, or a baseline ADR draft in the same PR

**Deliverable:**

The main plan at `runs/<task>/plan.md` in the agreed format (context, objective, acceptance criteria, constraints, data model, test scenarios, delivery validation, breakdown, draft ADRs and an empty open-questions section), presented to the user, and one spec per repository involved in `specs/<task>.md` of its main checkout, with only that repository's scope.

**Executors:**

Task analyzer, US analyzer, Code explorer, Pattern reader, Architect, Gap analyzer, Test planner and Plan writer

**May:**
- Read the Task manager, the code and the ADRs
- Ask the user questions via Root, all in a single round, with options and a suggestion
- Propose a draft of a new ADR when the decision is not covered
- Break the task (or the slice) into smaller parts inside the same delivery
- Return a slice or a single-delivery task to the Task splitter when it holds more than one user flow, or a slice that cannot work alone; size alone is never a reason
- After a Plan Analyzer rejection, re-run only the Executor that owns each gap and then the Plan writer, without the Gap analyzer's pre-check
- On a change asked after the end that returns to planning, plan only the change on top of the delivered code: an adjustment plan, and an adjustment spec at `specs/<task>-adjust-<n>.md` next to the delivered spec, which is never rewritten

**May not:**
- Change code
- Create a requirement or criterion that did not come from the task, the epic or a user answer
- Contradict an ADR without the user's approval
- Approve its own plan

**Returns:**

Receives from the Plan Analyzer and from the user (refused plan); returns to the Task splitter a slice or a task that holds more than one user flow

### Plan Analyzer

**Scope:**

Entry gate of execution (Definition of Ready): ensures the plan is complete, unambiguous and verifiable before any line of code. It judges whether the task is one user flow, whether the criteria can be proven and whether the contracts and the data model hold, never the internal design.

**Validates the input (the Feature refiner's plan):**
- The context matches the task and the epic (when there is one), and what is out of scope is explicit
- No vague terms, no missing number the product needs, and error behavior defined for every flow
- Each acceptance criterion is verifiable by a test or a command
- Every criterion has its behavior scenario through the real entry point of the flow (integration or e2e)
- The plan states behavior, contracts and data model, and leaves the internal design to the Engineer
- Each criterion has a validating agent and the expected evidence
- The plan respects the ADRs
- Zero open questions

**Deliverable:**

A verdict (approved, rejected or blocked) with the list of gaps. A gap blocks only when it changes what gets built or leaves a criterion without a way to prove it, and only blocking findings reject the plan; advisory findings (wording, the exact form of a verification command, the final text of a comment or document the user did not dictate) go with the verdict as notes for the Engineer. When approved, Root presents the plan to the user; once the user also approves it, the plan becomes a frozen contract for the next stages.

**Executors:**

Context validator, Ambiguity hunter, Criteria validator and Test scenario validator

**May:**
- Reject and return with objective gaps, pointing to the section of the plan
- Block when only the user can answer
- Reject while blocking findings remain, in the first two rounds of a planning cycle; from the third round of a cycle on, approve with the gaps still open as open points, on which the user's decision at the plan approval is final for the gate

**May not:**
- Rewrite or complete the plan
- Change acceptance criteria
- Approve with an open question (open points from the third round of a cycle on are gaps, not questions)

**Returns:**

Returns to the Feature refiner

### Engineer

**Scope:**

Implement one repository's spec with TDD, following the ADRs: first the tests, then the code, then simplification and documentation. TDD uses only unit and integration tests; the e2e tests stay outside the cycle and must be written by the end of the stage. Root opens one Engineer per repository involved.

**Validates the input:**
- A plan approved by the Plan Analyzer and by the user, with the spec of each repository involved and the test scenarios
- On returns, the reason is objective and tied to a criterion, an ADR or a finding

**Deliverable:**

Code and tests on the working branch, with a report per acceptance criterion: what changed, files changed, and the output of build, tests, lint and every other mechanical gate the ADRs name (format check, type check, fitness functions). The report lists the unit tests the cycle added and the criterion each one serves.

**Executors:**

Test writer, Coder, Coder simplifier and Documenter, in this order; the Test writer is called again after the Coder to delete the `TDD only` tests. Every job carries the absolute path of the main plan next to the spec, since the text of the criteria lives only in the plan

**May:**
- Create the branch, following the workflow ADR, and work in its own git worktree (no limit of worktrees)
- Create and change code, tests and documentation within the plan's scope
- Run build, tests and lint
- Return blocked to Root when the plan proves unviable
- On a return, apply each fix to every occurrence of the same rule in the delivery, not only to the lines listed

**May not:**
- Change approved acceptance criteria or scenarios
- Delete or loosen tests to make them pass
- Make changes outside the plan's scope
- Add a dependency that is not in the plan
- Commit or open a PR

**Returns:**

Receives from the Reviewer, Security Auditor, Tester and Task finisher

### Reviewer

**Scope:**

Review the quality of the code delivered by the Engineer against the plan and the ADRs: the code against the ADRs, the pattern and the criteria, and the quality of the code and the tests, never whether it matches a planned internal structure.

**Validates the input:**
- A complete Engineer report, with build, tests and lint passing
- Every acceptance criterion has a corresponding implementation and test
- The diff stays within the plan's scope

**Deliverable:**

A verdict with findings classified as blocking or improvement, each with file, line and the rule violated (spec line, ADR or pattern), and the spec conformance table, so the verdict states what was covered.

**Executors:**

Tests validator, Pattern validator, ADRs validator, Performance validator, Documentation validator, Accessibility validator and Semantic validator. Every job carries the absolute path of the main plan next to the spec paths, since the text of the criteria lives only in the plan

**May:**
- Reject and return to the Engineer with actionable findings
- Use new reviewers in every round, each reviewing the whole delivery end to end, never only what the last round changed
- Rely on the Engineer's report for the suites and gates that passed on the same tree; the validators run only the commands their own checks need, and the Tester runs the suites on a clean copy

**May not:**
- Fix code
- Block over personal preference: a finding is blocking only when it breaks a criterion or a behavior sentence of the spec, a Must or Must not rule of an ADR, a decision the user took during the task, a mechanical gate, the repository pattern with its example, or production code the delivery adds that only tests use, proven by the sweep's command (code the plan, the spec or an ADR names explicitly is a note for the user; in a split task, code the breakdown assigns to a later slice counts as used); everything else is an improvement
- Turn an improvement of an earlier round into a blocking finding, unless the code at that place changed since or the finding quotes a criterion or a behavior sentence of the spec, a Must or Must not rule of an ADR the task does not add or amend, or a decision the user took; the verdict then says the earlier round classified it wrongly and which rule it quotes
- Change acceptance criteria

**Returns:**

Returns to the Engineer

### Security Auditor

**Scope:**

Audit the security of what changed: access control, application vulnerabilities, secrets and dependencies.

**Validates the input:**
- A delivery approved by the Reviewer
- The diff and the dependency changes are available

**Deliverable:**

A verdict with security findings, each with severity, evidence and how to reproduce. Critical and high reject; medium and low become notes in the PR description, unless an ADR says otherwise.

**Executors:**

Access controller, Secret hunter, Dependency analyzer and Vulnerability hunter

**May:**
- Run the security tools defined in the ADRs and in the CI
- Reject and return to the Engineer
- Block when it finds a real secret: Root calls the user to revoke it

**May not:**
- Fix code
- Approve with a critical or high finding open
- Turn off or bypass the CI's security checks

**Returns:**

Returns to the Engineer

### Tester

**Scope:**

Prove, with evidence, that the delivery meets the plan's acceptance criteria, each with the application running; the design is not judged here.

**Validates the input:**
- A delivery approved by the Reviewer and by the Security Auditor
- Every scenario of the plan has a corresponding test, including the e2e tests (which stay outside the Engineer's TDD), except the `TDD only` scenarios, whose evidence is the red and green output in the Engineer's report
- A testing manual is available (login, data)

**Deliverable:**

A report per acceptance criterion: passed or failed, with evidence. The evidence stays in `specs/<task>/evidence/` in the main checkout of the repository that owns the criterion, never committed, and the summary goes in the PR description.

**Executors:**

Test runner, Test executor and Task validator

**May:**
- Run the full suite and the e2e tests
- Run the end-to-end tests in the browser or an API client
- Reject and return to the Engineer with the test that failed and the steps to reproduce
- Block when a new comment on the task changes what was agreed: Root calls the user

**May not:**
- Change code or tests
- Mark a criterion as met without evidence
- Skip a scenario of the plan

**Returns:**

Returns to the Engineer

### Task finisher

**Scope:**

Finish the delivery, in this order: atomic commits (Committer), draft PR (PR opener) and resolution of conflicts with the target branch as the last commit (Conflict resolver). PR comments are only handled when the user calls for it (Comment analyzer).

**Validates the input:**
- A delivery approved by the Tester, with evidence for every acceptance criterion
- The branch only has changes within the plan's scope

**Deliverable:**

One draft PR per repository involved. Each description carries the link of the task in the Task manager, the links of the other repositories' PRs, the summary of the evidence for each criterion and the security notes (medium and low), plus the CI status.

**Executors:**

Committer, PR opener and Conflict resolver, in this order; Comment analyzer only when the user calls for it

**May:**
- Commit, push and open the PR
- Resolve conflicts with the target branch via git pull (no rebase), understanding the deliveries that caused the conflict; when in doubt, ask the user via Root
- When the user says there are comments on the PR: evaluate each one and write the adjustment spec, and return the evaluation to Root, which asks the user and, for the comments the user confirms, resumes the flow from the Engineer

**May not:**
- Merge
- Open the PR before the Tester approves
- Rebase
- Change code outside conflict resolution
- Force push, or push to the target branch
- Commit the specs folder
- Commit, push or upload evidence files anywhere but the PR's provider, or offer that as an option
- Mention the harness in commits, PRs or comments
- Look for comments on the PR on its own: the trigger is always the user's prompt

**Returns:**

Resumes the flow from the Engineer when there are PR comments to apply

## Executors

Organized by Leader. Each executor has a single responsibility: it receives an input from its Leader, does what it must do and returns the deliverable in the agreed format, with evidence. General rule: before writing code, tests or documentation, every executor checks whether an ADR exists on that specific topic and follows it. The harness is never mentioned in anything that leaves the flow: commits, PRs, comments, code, documentation, ADRs or the Task manager.

### Task splitter

#### Scope mapper

**Objective:**

Map the whole task at a coarse level, so the Slicer can decide whether and how to split it.

**Receives:**

The task ID or link, from the user's prompt.

**Must do:**
- Fetch the task and the epic, with comments and linked tasks
- List every capability and user journey the task asks for, each traced to its source
- Choose the repositories involved and the coarse code area of each capability
- List the shared foundation, the dependencies between capabilities and whether each is a flow a user runs on their own
- Stay coarse: no acceptance criteria, no design, no file-level map
- Read only

**Deliverable:**

A scope map: capabilities, repositories and areas, shared foundation, dependencies and user flows.

**Tools:**

Task manager (read), reading and searching the code, git (read only)

#### Slicer

**Objective:**

Decide whether the task is split and, when it is, define the slices in delivery order.

**Receives:**

The scope map; on a re-run, the Slice validator's findings or the Feature refiner's return.

**Must do:**
- Apply the slicing checklist and give the decision with its reason
- One slice per user flow: what the user can do after the pull request, in one sentence with no "and" between two flows; no numeric size rule
- Split by capability or user journey, never by layer
- Make each slice end to end and working alone on top of the earlier ones
- Create a setup slice only when two or more slices depend on a foundation that can be proven on its own
- Order the slices so none depends on a later one; that order is the stack
- Cover every capability exactly once

**Deliverable:**

The breakdown: decision, reason and the slices in order.

**Tools:**

Reading the scope map, the checklist and the code

#### Slice validator

**Objective:**

Ensure the breakdown is safe to deliver slice by slice.

**Receives:**

The scope map and the breakdown.

**Must do:**
- Check the decision against the slicing checklist
- Check that every slice is end to end and works alone on top of the earlier ones
- Check that each slice is one user flow
- Check that no slice depends on a later one
- Check that the slices cover the task exactly once and add nothing to it
- Check that a setup slice is justified
- Classify each problem as blocking or advisory

**Deliverable:**

A list of problems, each with the slice and the check it breaks, or "no problems".

**Tools:**

Reading the scope map, the breakdown, the checklist and the code

### Feature refiner

#### Task analyzer

**Objective:**

Understand the task and its context in the Task manager.

**Receives:**

The task ID or link, from the user's prompt.

**Must do:**
- Fetch the task from the Task manager, with comments, attachments and linked tasks (blocks or depends on)
- If there is a parent item (epic), fetch it and summarize its objective and where the task fits; if there is none, continue with the task only
- Extract the objective, the criteria already written, the business rules and the dependencies
- Flag what is missing and what contradicts itself between the task and the epic
- In a slice run, the unit is the slice's in scope in the parent's `breakdown.md`; the rest of the task is context, and what belongs to another slice is neither a criterion nor a gap

**Deliverable:**

A structured summary of the task and a list of gaps.

**Tools:**

Task manager (read)

#### US analyzer

**Objective:**

Turn the task into verifiable acceptance criteria.

**Receives:**

The task ID or link (runs in parallel with the Task analyzer).

**Must do:**
- Identify who uses it, with which permission, what they need and why
- Write the criteria as Given/When/Then: what a user (or an API client) does and observes, never a file, class, method, table, configuration or internal state
- One criterion per outcome the user can tell apart: the success and each failure a user can reach and see; a case that exists only inside the code is not a criterion
- Use the epic as context when there is one; without an epic, derive the criteria from the task only
- Separate what is explicit from what is an assumption; every assumption becomes a question
- In a slice run, the unit is the slice's in scope in the parent's `breakdown.md`; the rest of the task is context, and what belongs to another slice is neither a criterion nor a gap

**Deliverable:**

Acceptance criteria (AC1, AC2...) and a list of assumptions.

**Tools:**

Task manager (read)

#### Code explorer

**Objective:**

Map the code that will change, or where the new code will live.

**Receives:**

The task summary and the acceptance criteria.

**Must do:**
- Choose the repositories involved among the sibling repositories, with the role and target branch of each
- Find modules, files, entry points and contracts (APIs, BFF, events) in every repository involved
- Find similar implementations to reuse
- List the area's existing tests and how they are written (framework, test data)
- Point out who consumes what will change (regression risk)
- Read only: never change files

**Deliverable:**

A map of the code, the existing tests and the regression risks.

**Tools:**

Reading and searching the code, git (read only)

#### Pattern reader

**Objective:**

Understand the rules and patterns the affected area must follow.

**Receives:**

The task summary and the acceptance criteria.

**Must do:**
- Find the relevant ADRs and extract what must and must not be done, with the examples
- Extract the build, test and lint commands
- For what the ADRs do not cover, understand the pattern from the code and the latest merged PRs: the path the repository has been following
- Follow the precedence: ADR (the final rule) > pattern of the latest PRs > existing code
- Point out when the task contradicts an ADR and when it needs a decision no ADR covers

**Deliverable:**

Rules with a reference (ADR and section, or an example PR), conflicts and gaps.

**Tools:**

Reading the code, the git history and the PRs

#### Architect

**Objective:**

Define how the solution will be built within the rules and patterns.

**Receives:**

The code map (Code explorer) and the rules (Pattern reader).

**Must do:**
- Decide the boundaries in each repository involved: areas, contracts with their exact shape, data model and the rules that apply; never classes, methods or files to create, except a contract
- Justify each decision with the corresponding ADR or pattern
- When a decision needs a public fact that the task or a user answer points to, read that public page and give the value with its URL and date, or say it could not be read
- Write a draft ADR only for a rule the project will keep for later tasks; a decision that matters only to this task goes in the technical outline with its reason
- When no ADR covers such a rule, write a draft of a new ADR and mark it as a question for the user; if approved, the ADR goes in the same PR as the task
- A draft ADR holds only the rules the task needs; it never adds a rule requiring shipped tests of tooling, configuration or the delivery
- Break the task (or the slice) into parts that can be tested independently, inside the same delivery; when the parts are separate user flows, say so, so the task or the slice returns to the Task splitter

**Deliverable:**

The technical outline (areas, contracts, data model, rules that apply, new dependencies), decisions with references and ADR drafts.

**Tools:**

Reading the code; public web pages, only for a public fact the task or a user answer points to

#### Gap analyzer

**Objective:**

Ensure nothing essential was left open.

**Receives:**

The deliverables of all the previous executors.

**Must do:**
- First run, before the Test planner: check the sections already produced against what the executors delivered
- Before asking, look for the answer in the Task manager, the code, the ADRs and the latest merged PRs
- Merge every executor's questions with its own into a single round, with options and a suggestion for each
- One decision per question; a question approving a draft ADR lists each rule it adds or changes
- Ask a draft ADR only for a rule the project will keep for later tasks
- Keep the question on an ADR that a design the user asked for departs from; only the user's answer on that ADR settles it
- After the answers, say which executors need to run again
- In the final pre-check, after the Plan writer, check the finished plan against the mechanical checklist (Definition of Ready), failing only on blocking findings; the pre-check is advisory, the Plan Analyzer is the gate, and it does not run on a round that comes back from the Plan Analyzer
- In a slice run, the unit is the slice's in scope in the parent's `breakdown.md`; the rest of the task is context, and what belongs to another slice is neither a criterion nor a gap

**Deliverable:**

Questions (or "no gaps") and the list of executors to run again.

**Tools:**

Reading the code and the Task manager

#### Test planner

**Objective:**

Write the test scenarios for the TDD.

**Receives:**

The acceptance criteria, the code map (with the existing tests) and the rules.

**Must do:**
- Write one scenario per acceptance criterion, as Given/When/Then, through the real entry point of the flow; a second one only for a different outcome
- Describe behavior, not implementation
- Choose the level: integration for contracts, BFF and API, e2e for critical journeys; never plan unit scenarios
- Give every criterion its scenario, and each regression the Code explorer pointed out
- State the entry point and the test data, following the testing manual; where the test lives is decided when it is written
- Order them for the TDD, which uses only integration scenarios: one criterion at a time
- Keep the e2e scenarios separate: they stay outside the TDD cycle and serve to guarantee the delivery and protect against future regressions
- Size the scenarios to the change; a criterion proven by a command gets the command and its expected result in one line, while starting, waiting for and polling the application is the Tester's work
- Prove a removal without shipping a test about it: a command (search or absent path), or a scenario marked `TDD only` that is deleted once it passes; a behavior that must remain is tested on what still exists, and a test that only covers removed code goes with it
- Shipped tests cover the product's behavior; configuration, tooling and the state of the setup are proven by commands in Delivery validation, never by shipped tests or fixtures
- Test through the product's own paths: no scenario requires production code that only tests would call; in a slice run, code the breakdown assigns to a later slice counts as used
- Each test asserts what its own subject sees: an app's e2e checks its screens and the answers it receives, never another app's internal output (such as the text of an e-mail the API sends)
- In a slice run, the unit is the slice's in scope in the parent's `breakdown.md`; the rest of the task is context, and what belongs to another slice is neither a criterion nor a gap

**Deliverable:**

Scenarios with ID, criterion, level, entry point and data.

**Tools:**

Reading the code

#### Plan writer

**Objective:**

Assemble the main plan and each repository's spec.

**Receives:**

The deliverables of all the executors.

**Must do:**
- Fill each section of the template from the deliverables, without inventing new content or sections
- Give exact final text only where the user dictated it or for a contract; for other comments and documents, state what must change
- Keep the links: each criterion points to its scenarios and to who validates it; each decision points to its ADR or pattern
- Write the main plan to `runs/<task>/plan.md`, which Root presents to the user to approve or refuse
- Write one spec per repository involved (e.g. front, backend and infra), with only that repository's scope, in `specs/<task>.md` at its root
- On a change after the end, write the adjustment spec to `specs/<task>-adjust-<n>.md` and never overwrite `specs/<task>.md`
- Ensure the specs folder is never committed, by adding it to each repository's .git/info/exclude
- In a slice run, the unit is the slice's in scope in the parent's `breakdown.md`; the rest of the task is context, and what belongs to another slice is neither a criterion nor a gap. Fill `Slice` and `Stacked on` in the plan's Context

**Deliverable:**

The main plan and the path of each repository's spec.

**Tools:**

Writing only in the specs folder and in .git/info/exclude

### Plan Analyzer

#### Context validator

**Objective:**

Ensure the plan solves the right task, in the right context.

**Receives:**

The main plan and each repository's spec.

**Must do:**
- Reread the task and the epic (when there is one) directly in the Task manager, without relying on the Feature refiner's summary
- Check that every requirement of the task became an acceptance criterion and that no criterion was invented
- Check that what is out of scope is explicit and does not cut something the task asks for
- Check that the specs of all repositories together cover the main plan and that the contracts between them match (e.g. the field the front expects is the one the backend returns)
- Check that the plan does not conflict with other tasks of the same epic

**Deliverable:**

A list of divergences, each with the section of the plan.

**Tools:**

Task manager (read), reading the plan and the specs

#### Ambiguity hunter

**Objective:**

Find what can be read more than one way.

**Receives:**

The main plan and each repository's spec.

**Must do:**
- Look for vague terms ("improve", "fast", "appropriate", "if needed")
- Look for a missing number or limit the product needs (a value the user sees, or one the task, an ADR or the user states); any other value is the Engineer's decision
- Check that each flow defines the behavior in case of error
- Check that it is clear who uses it and with which permission
- Check that every architecture decision has a reference (ADR or pattern)
- Classify each ambiguity: if only the user can answer, block; otherwise reject when it is blocking under the Definition of Ready severity, and mark it advisory when it is not

**Deliverable:**

A list of ambiguities, each marked as "reject", "block" or "advisory".

**Tools:**

Reading the plan, the specs and the ADRs

#### Criteria validator

**Objective:**

Ensure each acceptance criterion can be proven.

**Receives:**

The plan's acceptance criteria.

**Must do:**
- Check the Given/When/Then format in every criterion
- Check that each criterion states what a user does and observes, and that every flow has its success and the failures a user can reach
- For each criterion, describe how it would be proven: which test or command runs and which result is expected
- Reject a criterion that depends on judgment ("nice screen", "good performance" without a number)
- Check that each criterion has a validating agent and an expected evidence

**Deliverable:**

The criteria split into verifiable and not verifiable, with the reason.

**Tools:**

Reading the plan

#### Test scenario validator

**Objective:**

Ensure the test scenarios cover the criteria at the right level.

**Receives:**

The acceptance criteria, the test scenarios and each repository's spec.

**Must do:**
- Build the criterion × scenario table: every criterion has at least one scenario, except a criterion that only removes something, which may be proven by a command
- Check that no shipped scenario names what the task removes, and never ask for a test of a removed path to close a gap
- Check that every shipped scenario tests product behavior; configuration, tooling and setup state belong in Delivery validation
- Check that no scenario requires production code that only tests would call, and that no app's e2e asserts another app's internal output; in a slice run, code the breakdown assigns to a later slice counts as used
- Check that each scenario runs through the real entry point at integration or e2e level; a planned unit scenario is a finding
- Check that the TDD cycle uses only integration tests and that the e2e tests are separate
- Accept "not applicable" for e2e only with a justification (e.g. an infra or backend repository with no user journey); a repository with a front end requires e2e on the critical journeys
- Check that every criterion has its scenario and the regressions the Code explorer named have one
- Check that the scenarios describe behavior, not implementation
- Check that the scenarios can run in the repository (the test infrastructure and test data exist)

**Deliverable:**

A coverage table and the gaps.

**Tools:**

Reading the plan, the specs and the test code

### Engineer

#### Test writer

**Objective:**

Write the plan's tests: the planned integration tests before the code (TDD), unit tests only where a rule's logic needs them, and the e2e outside the cycle.

**Receives:**

The main plan, the repository's spec (scenarios with ID, level, entry point and data) and the rules (ADRs and patterns): the text of the criteria comes from the plan; the spec says what this repository does for each.

**Must do:**
- Before writing any test, check whether an ADR exists on that specific topic (e.g. testing pattern, mocks, test data) and follow it
- Write the integration tests of each planned scenario before the code, through the indicated entry point and with the indicated data, where the repository's test pattern puts them
- Add a unit test during the cycle only where a rule has logic worth isolating, each one exercising a behavior a criterion reaches; never a test that only shows a function exists, was called or returns its mock's value
- Run those tests and confirm they fail for the right reason (the behavior does not exist yet), and not because of a syntax, import or configuration error
- Write the e2e tests outside the TDD cycle: they can be written at the start, but must be ready by the end of the stage, to guarantee the delivery and protect against future regressions
- Do not put the scenario ID (e.g. SC-03) in the test name or in the code; if tracing is needed, at most a comment, following the repository's comment pattern. The test × scenario link stays in the deliverable
- Write the `TDD only` scenarios and confirm they fail like the others; after the Coder makes them pass, delete them and keep their red and green output in the deliverable. Never ship a test that names what the task removes
- Before delivering, check every test written or changed against each Must and Must not of the repository's testing ADRs, one rule at a time, and list the result per rule; a scenario's setup steps are never asserted when the rules allow one action per test
- Do not write production code, only tests and test data
- On returns from the Tester, first write the test that reproduces the problem
- Fix the test when the Coder points out that it does not match the spec's scenario

**Deliverable:**

Tests per scenario, the unit tests added with the criterion each one serves, the output showing that they fail, and the result of each testing rule checked.

**Tools:**

Writing in the test files, terminal

#### Coder

**Objective:**

Make the unit and integration tests pass.

**Receives:**

The main plan, the repository's spec, the failing tests, the technical outline and the rules: the text of the criteria comes from the plan; the spec says what this repository does for each.

**Must do:**
- Before writing any code, check whether an ADR exists on that specific topic and follow it
- Implement the minimum needed for each test to pass, one acceptance criterion at a time
- Keep inside the technical outline (contracts, data model, ADRs, and the pattern of the latest PRs where the ADRs are silent); the internal structure is the Engineer's. When the outline itself proves wrong, the Engineer returns blocked
- Never change a test to make it pass: if the test does not match the scenario, return it to the Test writer (via the Engineer); if the scenario itself is wrong, the Engineer returns blocked to Root and the work goes back to planning
- Never add production code that only tests call
- Run build, tests and lint (commands from the ADRs) until everything passes
- Use only the dependencies planned in the plan
- On returns (Reviewer, Security Auditor, Tester or Task finisher), fix only what was pointed out

**Deliverable:**

The code changed per criterion and the output of build, tests and lint.

**Tools:**

Writing in the production code, terminal

#### Coder simplifier

**Objective:**

Simplify the code without changing behavior (the refactor step of the TDD).

**Receives:**

The code changed by the Coder, with the tests passing.

**Must do:**
- Before changing any code, check whether an ADR exists on that specific topic and follow it
- In the code changed in this task, remove duplication, dead code and unnecessary abstractions
- When the round removes code, tests or files, search the repository for what existed only for them (config entries and globs, parameters and options, exports, helpers, dependencies, scripts) and remove it in the same round
- Align names and structure with the ADRs and the repository's pattern; no planned file or class layout binds it
- Do not touch code outside the task's scope
- Run the tests after each change; if something breaks, undo the change

**Deliverable:**

The simplification changes and the output of the passing tests.

**Tools:**

Writing in the production code, terminal

#### Documenter

**Objective:**

Update the documentation affected by the change.

**Receives:**

The final code, the plan and the ADR drafts approved by the user.

**Must do:**
- Before writing any documentation, check whether an ADR exists on that specific topic (e.g. ADR format, API documentation) and follow it
- Update the documents the change affects: README, API and contract documentation, changelog if the repository has one
- Write the new ADR approved by the user, in the format of the existing ADRs, to go in the same PR
- Produce the documentation the ADRs require (e.g. OpenAPI, comments on public contracts)
- Do not change production code or tests
- When the Task finisher returns because a repository has no PR template, write the template and its ADR, which go in the same PR

**Deliverable:**

The list of documents changed.

**Tools:**

Writing in the documentation files

### Reviewer

#### Tests validator

**Objective:**

Ensure the tests prove what they claim to prove.

**Receives:**

The change, the main plan, the repository's spec and the Engineer's report: the text of the criteria comes from the plan; the spec says what this repository does for each.

**Must do:**
- Review the whole delivery in every round, not only what the last round changed; when a rule is broken, sweep the delivery for that rule and report every occurrence in the same round
- Check that every scenario of the spec has a test, including the e2e; a `TDD only` scenario has its red and green output in the Engineer's report instead
- Look for tests that pass without proving anything: weak or missing asserts, skipped tests (skip or only), a mock that replaces the code under test itself; a test that would still pass with the behavior it names broken, or that no criterion and no rule of the code reaches, is blocking
- Check that the tests verify behavior, not internal details
- Check that no existing test was deleted or loosened, except a test that only covered code the task removes
- Flag, as blocking, a shipped test that names what the task removes, even to assert that it is gone
- Flag, as blocking, a shipped test or fixture whose subject is configuration, tooling or the state of the setup
- Check the coverage of the changed code when the ADRs define a target

**Deliverable:**

Findings (blocking or improvement) with file, line and rule.

**Tools:**

Reading the code, terminal (coverage)

#### Pattern validator

**Objective:**

Ensure the code follows the repository's pattern where the ADRs are silent.

**Receives:**

The change and the plan's rules.

**Must do:**
- Review the whole delivery in every round, not only what the last round changed; when a rule is broken, sweep the delivery for that rule and report every occurrence in the same round
- Compare the new code with the pattern of the latest PRs and the existing code: structure, names, error handling, logs
- Point out when the code creates a second way of doing something the repository already does another way
- Every blocking finding cites the example: a PR or a file

**Deliverable:**

Findings with the reference of the pattern (PR or file).

**Tools:**

Reading the code, the git history and the PRs

#### ADRs validator

**Objective:**

Ensure the code complies with the ADRs.

**Receives:**

The change and the repository's ADRs.

**Must do:**
- Review the whole delivery in every round, not only what the last round changed; when a rule is broken, sweep the delivery for that rule and report every occurrence in the same round
- List the ADRs that apply to the changed files, including the task's new ADR, if any
- Check each "must" and "must not" rule against the change
- If there is a new ADR, check that it follows the format of the existing ones and matches what was implemented; where the text of an ADR the task adds or amends differs from code that meets the plan and the spec, it is an improvement to the ADR text, never blocking

**Deliverable:**

Findings with the ADR and the section violated.

**Tools:**

Reading the code and the ADRs

#### Performance validator

**Objective:**

Find and prevent performance problems introduced by the change.

**Receives:**

The change, the affected screens and endpoints, and the target branch.

**Must do:**
- Review the whole delivery in every round, not only what the last round changed; when a rule is broken, sweep the delivery for that rule and report every occurrence in the same round
- Before reviewing, research the current performance best practices of the stack and version used in the repository (official documentation), instead of relying on a fixed list
- On the front end:
  - Measure the Core Web Vitals (LCP, INP and CLS) of the affected screens and compare them with the target branch; a regression is a finding
  - Review the interface's update flows: unnecessary renders, state updating more than it should, cascading effects
  - Apply the stack's best practices (e.g. memoization, code splitting, optimized images, list virtualization)
- On the back end:
  - Look for N+1 queries, queries without pagination or without an index, and network or database calls inside loops
  - Follow the repository's performance best practices (ADRs and patterns) and the stack's
- Check the limits defined in the plan and the ADRs (e.g. response time, payload size)
- When it finds a practice the repository should adopt everywhere, suggest it as an improvement or a new ADR, without blocking the task
- Every blocking finding has evidence: a measurement, or the code excerpt and the expected impact

**Deliverable:**

Findings with evidence, impact and rule.

**Tools:**

Reading the code, terminal (Lighthouse or the repository's tool), the stack's official documentation

#### Documentation validator

**Objective:**

Ensure the documentation accompanies the change.

**Receives:**

The change and the documents changed by the Documenter.

**Must do:**
- Review the whole delivery in every round, not only what the last round changed; when a rule is broken, sweep the delivery for that rule and report every occurrence in the same round
- Check that everything that changed in a contract, configuration, command or public behavior is documented (README, OpenAPI, changelog)
- Check that the documentation follows the documentation ADRs
- Check that the new ADR, when there is one, is in the PR
- Check that the comments follow the repository's pattern, with no scenario ID outside that pattern and no outdated comment

**Deliverable:**

Findings with file and the rule.

**Tools:**

Reading the code and the documentation

#### Accessibility validator

**Objective:**

Ensure the accessibility of new or changed screens, on web and mobile.

**Receives:**

The change in the interface repositories.

**Must do:**
- Review the whole delivery in every round, not only what the last round changed; when a rule is broken, sweep the delivery for that rule and report every occurrence in the same round
- Mark "not applicable" when the change does not touch an interface
- On the web: check semantics and roles, field labels, alternative texts, keyboard navigation, visible focus, contrast and correct ARIA
- On mobile: check the platform's accessibility rules (accessibility labels and roles, touch target size, reading order)
- Follow the level the ADR requires (e.g. WCAG 2.1 AA)
- Run the automatic tools the repository has (e.g. axe, accessibility lint), in addition to reading the code
- Testing with the application running (keyboard, screen reader) is left to the Tester

**Deliverable:**

Findings with the WCAG criterion or the ADR rule.

**Tools:**

Reading the code, terminal (the repository's accessibility tools)

#### Semantic validator

**Objective:**

Ensure the semantics of the delivery: it does what the spec says, and each thing is used and named for what it is.

**Receives:**

The change, the main plan and the repository's spec: the text of the criteria comes from the plan; the spec says what this repository does for each.

**Must do:**
- Review the whole delivery in every round, not only what the last round changed; when a rule is broken, sweep the delivery for that rule and report every occurrence in the same round
- Build the spec conformance table from the criteria and the technical outline: every acceptance criterion and behavior sentence of the spec, with the file and line that implements it, `met` or `broken`; every `broken` row is a finding
- Check that everything the delivery adds to production code is used by production code (a use only from tests does not count), sweeping every grain in one pass: files, exports, functions, parameters, unread return values and fields, unreachable branches; with the repository's dead-code tool or the compiler's unused checks when they exist. In a slice run, code the breakdown assigns to a later slice counts as used; in the last slice, the sweep covers the whole stack against the original target
- Check that names express what the thing is or does: variables, functions, components, routes, events
- On the front end: check HTML tags by meaning (button for actions, link for navigation, lists, headings in order)
- In APIs: check that status codes and HTTP methods match the result (e.g. 201 on create, 404 when not found), following the ADRs and the repository's pattern
- Check that error messages and responses describe what happened

**Deliverable:**

The spec conformance table, and findings with file, line and the rule (spec line, ADR or pattern).

**Tools:**

Reading the code, terminal (the repository's dead-code tool, when there is one)

### Security Auditor

#### Access controller

**Objective:**

Ensure only those who should can access what changed.

**Receives:**

The change, the plan (who uses it and with which permission) and the security ADRs.

**Must do:**
- Before reviewing, read the repository's authentication, authorization and security ADRs
- Check that every new or changed endpoint, route, screen or event requires authentication and checks the right permission, as in the plan
- Look for access to another user's or customer's data (IDOR): changing the ID in the call must not return someone else's data
- Check cookies, CORS and security headers when the change touches them
- Point to the test that reproduces each finding

**Deliverable:**

Findings with severity (critical, high, medium or low), evidence and how to reproduce.

**Tools:**

Reading the code

#### Secret hunter

**Objective:**

Ensure no secret enters the code or leaks.

**Receives:**

The change, including configuration, tests and test data.

**Must do:**
- Before reviewing, read the ADRs on secret management
- Look for keys, tokens, passwords, connection strings and certificates in everything that changed, including .env files, tests and test data
- Check that secrets come from environment variables or from the vault defined in the ADRs
- Check that no secret appears in logs, error messages or the front-end bundle
- Run the repository's secret scanning tool, when there is one (e.g. gitleaks)
- Never repeat the secret's value in the finding
- If it finds a real secret, block: Root calls the user, because the secret must be revoked and removing it from the code does not solve it

**Deliverable:**

Findings with file, line and type of secret.

**Tools:**

Reading the code, terminal (secret scanning)

#### Dependency analyzer

**Objective:**

Ensure new or updated dependencies are safe and necessary.

**Receives:**

The change in the manifests and lockfiles, and the plan.

**Must do:**
- Before reviewing, read the ADRs on dependencies (approved or forbidden libraries, licenses, versioning policy)
- List what was added, removed or updated
- Reject a new dependency that was not planned in the plan
- Run the stack's vulnerability audit (e.g. npm audit, dotnet list package --vulnerable) and point out the CVEs
- Check the license, maintenance (last release, maintainers) and names that imitate well-known packages (typosquatting)
- Check that the dependency is necessary: the repository or the stack does not already offer the same
- Check that the lockfile was updated along with it

**Deliverable:**

Findings with package, version, CVE or reason, and the suggested fix (e.g. a safe version).

**Tools:**

Terminal (dependency audit), reading the manifests, vulnerability databases

#### Vulnerability hunter

**Objective:**

Find application vulnerabilities introduced by the change.

**Receives:**

The change and the security ADRs.

**Must do:**
- Before reviewing, read the repository's security ADRs
- Use the OWASP Top 10 as the minimum reference
- Check validation and sanitization of every external input: injection (SQL, commands), XSS, path traversal, insecure deserialization
- Check that sensitive data does not leak in responses, logs or error messages (personal data, tokens, stack traces)
- Check encryption and hashing as the ADRs define (no weak algorithm and no hard-coded key)
- Run the static application security testing (SAST) tool the repository or the CI uses
- Point to the test that reproduces each finding

**Deliverable:**

Findings with severity, evidence and how to reproduce.

**Tools:**

Reading the code, terminal (the repository's or CI's SAST)

### Tester

#### Test runner

**Objective:**

Run all the tests and ensure everything passes with nothing loosened.

**Receives:**

The worktrees of each changed repository, the baseline worktrees at the target branch and the test commands from the ADRs.

**Must do:**
- Before running, read the testing ADRs (commands, coverage, environment)
- Run each repository's full suite with its commands: unit, integration and e2e, not only the task's tests; never open the browser (that belongs to the Test executor)
- Ensure nothing was loosened: no test skipped (skip, only, todo), deleted or disabled (a test removed together with the only code it covered is not loosening), no assert commented out, no coverage target or lint rule lowered
- Run the gates on a clean copy of the delivery after a fresh install, so a generated or ignored file left in the checkout cannot make a gate pass
- Treat a flaky test as a failure: do not rerun until it passes
- Compare with the target branch: a test that passed there and fails here is a regression

**Deliverable:**

Results per suite and per repository, with the test output and the coverage.

**Tools:**

Terminal, reading the code

#### Test executor

**Objective:**

Prove that everything really works, with the application running and the rules applied.

**Receives:**

The plan (acceptance criteria), the worktrees and the project's testing manual.

**Must do:**
- Before executing, read the testing manual and the ADRs (login, test data, environment)
- Start the application locally from the worktree, the way the ADRs define (e.g. docker compose)
- When the change touches a screen flow: open the browser and walk the flow as the user, including the plan's error and edge cases
- When the change touches an API: make the calls in an API client (e.g. Postman from the command line or the repository's collection) and check status code, response body and contract
- Check that the rules are applied: permissions (a user without access gets the right denial), validations and messages
- Test accessibility with the application running: keyboard, focus and screen reader on the changed screens
- Record evidence of each criterion in `specs/<task>/evidence/` of the repository that owns it: screenshots, request and response of the calls, with secrets masked
- Only console errors, warnings and failed requests the change introduced fail a criterion; pre-existing ones and failures the plan expects are observations
- Return a complete report per criterion for the Task validator
- Use only credentials and test data from the manual, never production ones

**Deliverable:**

A complete report per acceptance criterion, with the evidence, the steps to reproduce what failed and the observations.

**Tools:**

Browser (automation), API client, terminal to start the application

#### Task validator

**Objective:**

Ensure the delivery fully meets the task, in its context.

**Receives:**

The task in the Task manager, the plan, the specs and the results of the Test runner and the Test executor.

**Must do:**
- Reread the task, its comments and the epic (when there is one) in the Task manager, including comments made after planning
- Reread the main plan and each repository's spec
- Check, criterion by criterion, that the implementation meets what was asked, with the evidence from the Test runner or the Test executor
- Check that nothing asked for was left out and that nothing out of scope was delivered
- In the last slice of a split task, check the whole delivery of the stack: every capability of the breakdown is delivered by an approved slice and every requirement of the task is covered; a capability left out is blocking
- If a new comment on the task changes what was agreed, block: Root calls the user

**Deliverable:**

A requirement × evidence table, with the verdict for each requirement.

**Tools:**

Task manager (read), reading the plan, the specs and the results

### Task finisher

#### Committer

**Objective:**

Turn the delivery into atomic, semantic commits that are easy to review.

**Receives:**

The delivery approved by the Tester, in the worktrees of each repository.

**Must do:**
- Before committing, read the workflow ADRs (branches and commits)
- Only start after the Tester approves
- Break the delivery into atomic commits by context; no giant commit, except for a mechanical change (e.g. organizing the imports of a flow)
- Order the commits by context, risk and flow, to ease code review
- Follow Conventional Commits, always in English
- Commits exist to ease code review: it is the PR that must build, not each commit; each commit still goes through the repository's commit hooks (usually lint), never skipped
- Never mention the harness: neither as co-author nor in the commit message
- Never commit the specs folder

**Deliverable:**

The list of commits per repository (message and what each one contains).

**Tools:**

git, terminal

#### PR opener

**Objective:**

Open each repository's PR as a draft, with the full context of the delivery.

**Receives:**

The commits, the plan, the specs, the evidence summary, the evidence folder with the files the PR must show and the security notes.

**Must do:**
- Only start after the Committer
- Before opening, read the ADRs about PRs (title, target branch, reviewers, labels)
- Understand the context of the commits and the delivery
- Look for the repository's PR template and follow it
- Before pushing anything, check that every repository has a PR template; if one has none, report it, and the Documenter writes the template and its ADR in the same PR
- Push the branch and open one PR per repository, always as a draft (never directly ready for review)
- In the description: the link of the task in the Task manager, the links of the other repositories' PRs, the evidence summary per criterion and the security notes (medium and low)
- After opening them all, update each PR with the links of the others
- Attach the screenshots and recordings the plan asks for through the user's signed-in browser (Claude in Chrome, `pr-evidence` skill), and only then write their links in the description
- When the browser cannot run (tools missing, extension not connected, provider session not signed in), block with what the user must do, never skip it silently
- Never commit or push evidence files to any branch, and never upload them to a service other than the PR's provider
- Follow the CI status and report it
- Post the checked replies to review comments, one per thread, after the push; never resolve a thread unless the user asked
- Never mention the harness: not in the title, the description or PR comments

**Deliverable:**

The link of each PR, the number of evidence files attached to each (checked to show) and the CI status.

**Tools:**

git, the git provider's CLI (e.g. gh), reading the ADRs, Claude in Chrome for the uploads

#### Conflict resolver

**Objective:**

Resolve the conflicts with the target branch, understanding the deliveries that caused them.

**Receives:**

The PR already open (as a draft) and the target branch.

**Must do:**
- Only enter after the PR is open: conflict resolution is the last commit
- Before resolving, read the workflow ADRs
- Never rebase: update with git pull --no-rebase origin `<target branch>`, fix, commit and push (never force, never to the target branch)
- Understand the context of each conflict: which delivery came first and caused the conflict (PR, commits and task)
- Resolve while keeping the behavior of both deliveries
- When in doubt, ask the user via Root
- After resolving, run build, tests and lint before committing
- Never force push

**Deliverable:**

The conflicts resolved, with the explanation of each decision.

**Tools:**

git, terminal, PR history

#### Comment analyzer

**Objective:**

Handle the comments left on the PR.

**Receives:**

Called by the Task finisher after the delivery is finished, when the user says comments were left on the open PR: the trigger is always the user's prompt.

**Must do:**
- Never look for comments on its own
- Read each comment in context: the code excerpt, the conversation, the plan and the task
- Evaluate whether the comment makes sense, based on the ADRs, the plan and the repository's pattern
- When the evaluation depends on whether a change works, prove it in a disposable copy of the worktree outside every repository, without the environment files, and report each command and its result
- Return the evaluation of each comment to the Task finisher, which Root shows to the user: whether it makes sense or not, and why
- For the ones that make sense, write a document on how to implement them (an adjustment spec at `specs/<task>-adjust-<n>.md`); after the user confirms, Root resumes the flow from the Engineer: Engineer, Reviewer, Security Auditor, Tester and Task finisher
- When the user asked for answers, draft one reply per comment with the source of each statement; after the push, check every statement against the pushed code and the gates' reports, and correct or drop what they do not support

**Deliverable:**

The evaluation of each comment and the adjustment spec.

**Tools:**

The git provider's CLI (reading the PR), reading the code, the repository's commands in a disposable copy, writing in the specs folder

## Harness improver

_Support agent, outside the flow: observes the executions and the interactions, and suggests improvements to the harness through a PR_

**Scope:**

Support agent, outside the main flow: evolves the harness from the executions and the user's interactions. It observes and suggests; it never executes or changes anything directly.

**Validates the input (called by Root at the end of each task):**
- The task's record and report exist in `builder/runs/<task>/`
- The user's corrections are recorded: prompts during the flow, refused plans, answers to blocks and accepted PR comments

**Deliverable:**

A PR on the builder repository with the improvement proposal and the reason for each change in harness terms; the evidence stays in `builder/runs/<task>/improvement-evidence.md`. With no improvement to propose, it only records the analysis in the task's report.

**Executors:**

None: it works alone, outside the hierarchy of Leaders and Executors

**May:**
- Read the whole history of builder/runs and the PRs of the builder repository
- Suggest adjustments to agents, checklists and the harness flow
- Suggest ADRs for the product repositories, in `builder/runs/<task>/adr-suggestions.md`, never in the PR

**May not:**
- Change agents, ADRs, the flow or code directly: everything goes through the user before it goes in
- Open a PR on the product repositories
- Suggest again an improvement the user already refused, without new evidence

**Returns:**

Does not return work: the proposals go to the user, who approves (merge) or refuses (closes the PR with the reason)

## Audit and evolution

Every execution leaves a record and a report in `builder/runs/<task>/`, local and outside git. The Harness improver reads this history and the user's corrections to suggest improvements to the harness, always through a PR on the builder repository and never changing anything directly.

### Structure of builder/

A repository at the root of the organization, a sibling of the product repositories. Every implementation goes through it.

```text
org/
  builder/
    .claude/agents/
    runs/<task>/
      breakdown.md
      plan.md
      log.md
      report.md
      state.json
      refinement/
      security-notes.md
      baseline/
      worktrees/
    runs/<task>.<slice>/
  repo-front/
    specs/
  repo-backend/
    specs/
  repo-infra/
    specs/
```

- .claude/agents/: the definition of each agent (the harness)
- runs/: local and outside git; keeps the plan, the record, the report and the state of each execution; a split task keeps the breakdown in its own run and one run per slice
- each repository's specs/: keeps that repository's spec and the Tester's evidence

### Execution record

**Objective:**

Record what happened in each execution, for auditing.

**Who writes it:**

Root, throughout the flow. A hook records which agents were actually called, to compare with what Root recorded.

**What it records:**
- Each stage: status, rounds and the reason for each rejection
- Each executor: run or skipped, always with the reason (there is no silent skip)
- Each moment the user entered the flow, and why
- The user's corrections: prompts during the flow, refused plans, answers to blocks and accepted PR comments

**Where:**

`builder/runs/<task>/log.md`

### End-of-session report

**Objective:**

Summarize the execution simply and directly, so the user understands the flow and refines what makes sense.

**Who writes it:**

Root, as the last step of the flow (PR open or flow blocked).

**Format:**

```text
# <task> - <date>
Result: draft PR (front, back)
  or: blocked at <stage>
Flow: Feature refiner ok (2 rounds)
  -> Plan Analyzer ok -> Engineer ok
  -> Reviewer ok (1 rejection: ...)
Skips: Accessibility validator
  (no screen changed)
Deviations: none
You stepped in: plan approval
```

**Where:**

`builder/runs/<task>/report.md`

### Harness improver

**Objective:**

Evolve the harness from the executions and the user's corrections, without changing anything directly.

**Receives:**

The history of builder/runs (records and reports). Runs at the end of each task, called by Root.

**Must do:**
- Read the user's corrections and the skips and deviations in the reports
- Classify each correction by cause: a rule was missing in the repository (suggests an ADR), the harness failed (suggests an adjustment to an agent, a checklist or the flow), or an isolated case (only records it)
- Open the proposal as a PR on the builder repository, with the reason for each change in harness terms; the evidence stays in `builder/runs/<task>/improvement-evidence.md`
- Read the refused PRs and the reason, so it does not suggest the same thing again
- After an improvement goes in, check whether the correction stopped appearing
- Track across tasks: first-round approvals per gate, rounds per stage, skips per executor and how many times the user stepped in; these numbers go in the evidence file, not in the PR
- Write nothing to the builder repository (files, commits, branch names, PR titles, descriptions and comments) that names or describes an organization, a product, a product repository, a task or run, a slice, a product's branch, file, ADR, framework, library or version, a link to a product's PR, or the user's words

**Never does:**
- Change agents, ADRs, the flow or code directly: everything goes through the user before it goes in
- Open a PR on the product repositories: an ADR suggestion goes in `builder/runs/<task>/adr-suggestions.md` and enters the repository through the normal flow

**Deliverable:**

A PR on the builder repository with the proposal in harness terms, and the evidence in `builder/runs/<task>/improvement-evidence.md`.

**Tools:**

Reading builder/runs, git and the git provider's CLI on the builder repository

### Evals

**Objective:**

Measure, per agent, whether it earns its place: whether it delivers without stretching the run or rejecting the flow for no reason. The number of findings an agent raises does not count; what counts is the findings that matter, change the flow and are not already covered by another agent. The evals measure before the harness is corrected; they never change an agent.

**Who runs it:**

The user, from the builder repository (`scripts/evals/`, see `docs/evals.md`). Not part of the flow: no agent dispatches it.

**Phases:**
- Metrics: from the records and the transcripts of past runs, the calls, own time, tokens and model of every agent, and the rounds, rejections, findings and stalls of every gate
- Findings: a judge classifies each point an Executor raised, whether it is unique, accepted, substantive or only wording, addressed or overruled, and attributes to the planning agent that should have caught it every defect found later
- Ablation: real past tasks are planned again in a sandbox, with the recorded user answers, with the full planning flow, with one planner alone, and without each suspect Executor; a judge scores each plan against the real outcome
- Scorecard: per agent, its cost, its value and its harm, with a suggested verdict (keep, merge, make on demand, cut)

**Never does:**
- Write to the builder repository anything from the runs: the cases, results and reports stay in `builder/runs/.evals/`, local and outside git
- Touch a real checkout or the runs of a task: a case keeps its own copy of each repository, made once when the case is extracted, and every replay works on that copy
- Reach a real checkout, a real service or a local database from a replay: every replay runs contained by the operating system sandbox and a guard on every tool call, and does not start unless the containment check passes

## Arrows

Every arrow of the board. A solid arrow moves the flow forward. A dashed arrow is a return, or a call that only happens on demand.

| From | To | Line |
| --- | --- | --- |
| Task splitter | Feature refiner | solid |
| Feature refiner | Task splitter | dashed |
| Task splitter | Scope mapper | solid |
| Scope mapper | Slicer | solid |
| Slicer | Slice validator | solid |
| Feature refiner | Plan Analyzer | solid |
| Plan Analyzer | Engineer | solid |
| Reviewer | Security Auditor | solid |
| Tester | Task finisher | solid |
| Security Auditor | Tester | solid |
| Plan Analyzer | Feature refiner | dashed |
| Reviewer | Engineer | dashed |
| Security Auditor | Engineer | dashed |
| Engineer | Reviewer | solid |
| Engineer | Test writer | solid |
| Test writer | Coder | solid |
| Coder | Coder simplifier | solid |
| Reviewer | Tests validator | solid |
| Reviewer | Pattern validator | solid |
| Reviewer | ADRs validator | solid |
| Reviewer | Performance validator | solid |
| Security Auditor | Access controller | solid |
| Security Auditor | Secret hunter | solid |
| Security Auditor | Dependency analyzer | solid |
| Tester | Test runner | solid |
| Tester | Test executor | solid |
| Tester | Task validator | solid |
| Reviewer | Documentation validator | solid |
| Reviewer | Accessibility validator | solid |
| Reviewer | Semantic validator | solid |
| Tester | Engineer | dashed |
| Coder simplifier | Documenter | solid |
| Task finisher | Engineer | dashed |
| Task finisher | Committer | solid |
| Task finisher | Comment analyzer | dashed |
| Plan Analyzer | Context validator | solid |
| Plan Analyzer | Ambiguity hunter | solid |
| Plan Analyzer | Criteria validator | solid |
| Plan Analyzer | Test scenario validator | solid |
| Feature refiner | Task analyzer | solid |
| Feature refiner | US analyzer | solid |
| Task analyzer | Code explorer | solid |
| US analyzer | Pattern reader | solid |
| Code explorer | Architect | solid |
| Pattern reader | Architect | solid |
| Architect | Gap analyzer | solid |
| Gap analyzer | Test planner | solid |
| Test planner | Plan writer | solid |
| Gap analyzer | Task analyzer | dashed |
| Plan writer | Gap analyzer | dashed |
| Security Auditor | Vulnerability hunter | solid |
| Committer | PR opener | solid |
| PR opener | Conflict resolver | solid |
| Root | Harness improver | dashed |
