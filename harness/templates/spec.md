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

### AC1 - <short name>

- Given <context>
- When <action>
- Then <verifiable outcome>

## Solution design

Each decision references the ADR (and section) or the pattern (PR or file) that justifies it.

- Where each part goes: <modules and files>
- New or changed contracts: <APIs, BFF, events, with consumer and provider>
- Structure: <decision> - <ADR reference | pattern reference>
- Draft ADRs approved by the user: <full text of each one, or "none">

## Constraints

- <constraint> - <ADR reference | pattern reference>
- Allowed dependencies: <only those named in the plan, or "none new">

## Test scenarios

### TDD scenarios (unit and integration)

| ID | Criterion | Level | File | Data |
|----|-----------|-------|------|------|
| SC-01 | AC1 | integration | <path> | <test data> |

### End-to-end scenarios (outside the TDD cycle)

| ID | Criterion | Level | File | Data |
|----|-----------|-------|------|------|
| SC-10 | AC1 | e2e | <path> | <test data> |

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
