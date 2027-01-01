# Definition of Ready

Mechanical checklist applied to the main plan and to every repository spec. The Plan Analyzer is the gate: its validators own the sections below, as named in each heading. The Gap analyzer runs the same list as an advisory pre-check before the plan leaves refinement; its result never approves the plan. Every item must pass. Any failure is reported with the plan section it refers to.

## Severity

Every finding is classified, by the validators, the pre-check and the gate alike:

- **Blocking**: the gap changes what gets built or leaves a criterion without a way to prove it. That is: the plan contradicts the task, a criterion, an ADR or a user decision; a criterion has no test or command that can prove it, or no expected result; a question that changes scope or behavior is open; or the Engineer could not tell what to build or how the result is proven. A design the user asked for that departs from an ADR still contradicts it until a recorded user answer says how (amend the ADR, an exception for this task only, or follow the ADR), and a decision the plan attributes to the user without a recorded answer is an open question.
- **Advisory**: anything else, such as internal structure, names, any value the plan does not need to fix, wording, the exact flags or polling of a verification command, line numbers that may drift, or the final text of a comment or document the user did not dictate. Advisory findings never reject the plan: they go with the verdict as notes for the Engineer, and the execution gates (Reviewer and Tester) check the result.

Only blocking findings fail an item of this list.

## Plan structure (Context validator)

- [ ] The main plan is at `runs/<task>/plan.md` (for a slice, `runs/<task>.<slice>/plan.md`) and contains every section of the plan template: Context, Objective, Acceptance criteria, Constraints, Data model, Test scenarios, Delivery validation, Breakdown, Draft ADRs, Open questions.
- [ ] Open questions is empty.
- [ ] One spec exists per repository involved, at `specs/<task>.md` in that repository's main checkout, containing only the scope of that repository. On a change after the end, the plan covers only the change, the delivered criteria it leaves untouched are checked as regressions, and each repository it touches has an adjustment spec at `specs/<task>-adjust-<n>.md` next to the delivered spec, which is unchanged.

## Context and scope (Context validator)

- [ ] The context matches the task and the epic (when there is one).
- [ ] Every requirement of the task became an acceptance criterion, and no criterion was invented: each one traces to the task, the epic or a user answer.
- [ ] Out of scope is explicit and does not cut anything the task asks for.
- [ ] The specs, taken together, cover the main plan, and the contracts between repositories match (for example, the field the front expects is the field the backend returns).
- [ ] The plan does not conflict with other tasks of the same epic.
- [ ] The plan states behavior, contracts and data model, and leaves the internal structure to the Engineer.

## Slice (Context validator)

Applies when the plan's Context names a slice; for a single delivery the items pass as not applicable.

- [ ] The plan covers only the slice's in scope in the parent run's `breakdown.md` (named in the Context): every requirement of the slice became a criterion, and nothing of another slice was planned.
- [ ] Out of scope names the other slices.
- [ ] The slice works alone on top of the earlier slices: no criterion depends on a later slice.
- [ ] The repositories' target branches are the previous slice's branches (Stacked on), or the original target for the first slice that touches a repository.

## Ambiguity (Ambiguity hunter)

- [ ] No vague terms (for example "improve", "fast", "adequate", "if necessary").
- [ ] No missing number or limit the product needs: a value the user sees, or one the task, an ADR or the user states (for example how long a sign-in link lasts). Any other value (an internal timeout, a page size, a format) follows the repository pattern and is the Engineer's decision, not an ambiguity.
- [ ] Error behavior is defined for every flow.
- [ ] A flow that can end in more than two ways has one outcome table (plan template, Constraints), and the criteria, constraints and scenarios cite its rows instead of restating the cases in their own words. Rows that end differently name what the code sees to tell them apart, or a user answer settles the pair.
- [ ] When the task brings a visual reference, the plan has its Reference differences table (plan template, Constraints), measured from the rendered reference, and every `keep` row cites the task or the user answer that decided it.
- [ ] It is clear who uses each feature and with which permission.
- [ ] Every assumption was turned into a question and answered.

## Acceptance criteria (Criteria validator)

- [ ] Every criterion uses the Given/When/Then format.
- [ ] Every criterion states what a user (or an API client) does and observes, and names no file, class, method, table, configuration or internal state.
- [ ] Every flow has its success and the failures a user can reach.
- [ ] The criteria are written once, in the main plan; each spec lists the IDs it serves and what that repository does for each.
- [ ] Every criterion is verifiable by a test or a command, with the expected result stated.
- [ ] No criterion depends on judgment (for example "nice screen", or "good performance" without a number).
- [ ] Every criterion has a validator (test-runner, test-executor or task-validator) and an expected evidence.
- [ ] Every place the Context lists under "Not met today" (the current code does not meet a criterion there yet) has a planned change in the plan or the spec.

## Test scenarios (Test scenario validator)

- [ ] Every criterion has its scenario (criterion x scenario table is complete). A criterion that only removes something may instead be proven by a command in Delivery validation (a search or an absent path).
- [ ] No shipped scenario names what the task removes. A removal is proven by a command or by a scenario marked `TDD only` (run red then green, then deleted); a behavior that must remain where something was removed (an access gate, a listing) is tested on a path or case that still exists.
- [ ] Every shipped scenario tests product behavior. Configuration, tooling and the state of the setup (files, config values, script strings, CI or README text, a blank page) are proven by commands in Delivery validation, never by shipped tests or fixtures.
- [ ] No scenario requires production code that only tests would call, and no app's e2e scenario asserts another app's internal output (each app proves its own). In a slice run, code the parent's `breakdown.md` assigns to a later slice counts as used when the scenario names that slice.
- [ ] Each scenario has an ID, criterion, level, entry point and data, and runs through the real entry point of the flow (endpoint, screen or command).
- [ ] Levels are right: integration for contracts, BFF and API, e2e for critical journeys. No unit scenario is planned.
- [ ] Every criterion has its scenario, and the regressions the Code explorer named have one. A second scenario for the same criterion observes a different outcome.
- [ ] Scenarios describe behavior, not implementation.
- [ ] The TDD cycle contains only integration scenarios, ordered one criterion at a time.
- [ ] End-to-end scenarios are separate from the TDD cycle. "Not applicable" is accepted only with a justification; a repository with a front end requires e2e for critical journeys.
- [ ] Scenarios can run in the repository: test infrastructure and test data exist.

## ADRs and patterns (Context validator)

- [ ] The plan respects the repository ADRs.
- [ ] Every architecture decision references an ADR or a pattern (PR or file), or, when it matters only to this task, states its reason in the technical outline.
- [ ] Where no ADR covers a rule the project will keep for later tasks (a library choice, a pattern every feature follows), a draft ADR was asked in the question round and approved by the user, and its full text is in the plan's Draft ADRs section.
- [ ] Every new dependency names its exact version and the evidence that it installs against the repository's installed versions (command and result), and the framework or an existing library does not already provide the capability.
- [ ] Build, test and lint commands are identified from the ADRs (or, when the user chose to proceed without ADRs, from the repository's scripts, named as such).
