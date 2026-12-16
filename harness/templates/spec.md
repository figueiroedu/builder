# Spec: <task id> - <repository name>

Scope: only what belongs to this repository. The main plan is the contract for the whole task.

## Context

- Task: <link to the task in the task manager>
- Main plan: <absolute path to runs/<task>/plan.md>
- Target branch: <branch the PR goes to>
- Role of this repository: <what this repository delivers>

## Objective

<what this repository must deliver>

## Acceptance criteria

The criteria are written once, in the main plan. List the IDs this repository serves and what it does for each, without copying their text.

| Criterion | What this repository does |
|-----------|---------------------------|
| AC1 | <its part of the flow> |

## Technical outline

What is built and its boundaries; the internal structure (classes, methods, files) is the Engineer's decision, except where one is a contract. Each item references the ADR (and section) or the pattern (PR or file) that justifies it.

- Areas: <modules or folders this repository's change touches, not a list of files>
- New or changed contracts: <API, BFF, event or configuration key, with its exact shape, consumer and provider>
- Data model: <the part of the main plan's Data model this repository stores, by model name, or "none">
- ADRs and patterns that apply: <rule> - <ADR reference | pattern reference>
- Decisions for this task only: <decision and its reason, or "none">
- New dependencies: <name and reason, or "none">
- Draft ADRs approved by the user: <full text of each one, or "none">

## Constraints

- <constraint> - <ADR reference | pattern reference>
- Allowed dependencies: <only those named in the plan, or "none new">

## Test scenarios

### TDD scenarios (integration)

| ID | Criterion | Level | Entry point | Data |
|----|-----------|-------|-------------|------|
| SC-01 | AC1 | integration | <endpoint, screen or command> | <test data> |

### End-to-end scenarios (outside the TDD cycle)

| ID | Criterion | Level | Entry point | Data |
|----|-----------|-------|-------------|------|
| SC-10 | AC1 | e2e | <screen or journey> | <test data> |

## Commands

Build, test and lint commands taken from the repository ADRs.

- Build: <command> (<ADR reference>)
- Test: <command> (<ADR reference>)
- Lint: <command> (<ADR reference>)

## Delivery validation

| Criterion | Validator | Expected evidence |
|-----------|-----------|-------------------|
| AC1 | <test-runner, test-executor or task-validator> | <test or command and expected result> |

## Open questions

None.
