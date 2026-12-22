# Plan: <task id> - <title>

## Context

- Task: <link to the task in the task manager>
- Epic: <link and one-line objective, or "none">
- Summary: <what the task asks and where it fits>
- Out of scope: <explicit list>
- Not met today: <each criterion the current code does not meet yet, with the screen, state or endpoint where, from the Code explorer; or "none">
- Visual reference: <path or link of the wireframe, mockup or screenshot, and the widths it was measured at; or "none">
- Repositories involved: <sibling repository directory, role, target branch and absolute spec path, one per line>
- Slice: <"<id> (<n> of <N>), breakdown: <absolute path of runs/<task>/breakdown.md>", or "none (single delivery)">
- Stacked on: <the previous slice's branch per repository, or "none">

## Objective

<one paragraph>

## Acceptance criteria

Each criterion states what a user (or the client of an API) does and observes, and is verifiable by a test or a command. One criterion per outcome the user can tell apart: the success and each failure a user can reach and see. A criterion never names a file, class, method, table, configuration or internal state. The criteria are written once, here; each repository spec lists the IDs it serves.

### AC1 - <short name>

- Given <context>
- When <action>
- Then <verifiable outcome>

### AC2 - <short name>

- Given <context>
- When <action>
- Then <verifiable outcome>

## Constraints

Each constraint references the ADR (and section) or the pattern (PR or file) it comes from.

- <constraint> - <ADR reference | pattern reference>

### Outcome table

Only when a flow can end in more than two ways (a callback, a link, a token or state hand-off, a retry); otherwise omit this subsection. One row per case the flow can meet, written once here: the criteria, the constraints, the scenarios and the specs cite the rows by ID instead of restating them.

| Row | Case (input and state) | What the user observes | State left behind |
|-----|------------------------|------------------------|-------------------|
| R1 | <case> | <response, screen or redirect> | <what is created, consumed or cleared> |

### Reference differences

Only when the task brings a visual reference (a wireframe, a mockup, a screenshot); otherwise omit this subsection. Measured from the reference rendered in the browser, at the widths the task or the reference names. One row per value the delivery will render differently from the reference, the design system's defaults included.

| Row | Screen, state and width | Reference (measured) | Delivery | Decision |
|-----|-------------------------|----------------------|----------|----------|
| D1 | <screen, state, width> | <value> | <value> | match: <how> / keep: <user answer that decided it> |

## Data model

Only when the task adds or changes stored data; otherwise "unchanged". One table per model, so the user sees the tables and their relationships while approving.

| Model | Field | Type | Key, constraint or relation | On delete |
|-------|-------|------|-----------------------------|-----------|
| <model> | <field> | <type> | <primary key, unique, references model.field> | <cascade, restrict or none> |

## Test scenarios

### TDD scenarios (integration)

One scenario per criterion, through the real entry point of the flow, ordered for TDD one criterion at a time. Unit scenarios are not planned: the Engineer adds unit tests during the cycle where a rule has logic worth isolating. Where each test lives follows the repository's test pattern.

| ID | Criterion | Level | Entry point | Data |
|----|-----------|-------|-------------|------|
| SC-01 | AC1 | integration | <endpoint, screen or command> | <test data> |

Scenarios describe behavior, not implementation: every criterion has its scenario, and each regression the Code explorer named has one. Shipped tests cover the product's behavior; configuration, tooling and the state of the setup are proven by commands in Delivery validation.

A scenario that only proves that something the task removes is gone is marked `TDD only` in its Level (for example `integration, TDD only`): it is written and run red then green during the cycle, then deleted, and its recorded runs are its evidence. Shipped tests never name what the task removes.

### End-to-end scenarios (outside the TDD cycle)

| ID | Criterion | Level | Entry point | Data |
|----|-----------|-------|-------------|------|
| SC-10 | AC1 | e2e | <screen or journey> | <test data> |

"Not applicable" for e2e requires a justification (for example an infra repository or a backend without a user journey).

## Delivery validation

Validator is one of: test-runner (automated suites), test-executor (application running: browser or API client), task-validator (requirement coverage only). One line per criterion: the test or command and its expected result; how to run it is decided by the Tester.

| Criterion | Validator | Expected evidence |
|-----------|-----------|-------------------|
| AC1 | <test-runner, test-executor or task-validator> | <test or command and expected result> |
| AC2 | <test-runner, test-executor or task-validator> | <test or command and expected result> |

## Breakdown

Independently testable parts, in delivery order, when the task (or the slice) needs more than one step. Otherwise state "single part". Parts are an implementation order inside the same delivery: there is still one branch and one draft PR per repository. Splitting the task into separate deliveries is the Task splitter's decision, recorded in `breakdown.md`, never a breakdown of this plan.

| Order | Part | Repository | Depends on (contract) |
|-------|------|------------|-----------------------|
| 1 | <part> | <repo> | <contract or none> |

## Draft ADRs

Draft ADRs the user approved in the question round, with their full text, or "none". The Documenter turns each one into an ADR file in the same PR.

- <repo>: <title> - <full text or path inside this plan>

## Open questions

None.
