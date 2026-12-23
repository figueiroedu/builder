# Execution record: <task id>

Written by Root throughout the flow. Every stage and every Executor is recorded. There is no silent skip.

## Stages

### <stage name> - round <n>

- Status: <approved | rejected | blocked>
- Rejection reason: <full reason, or "none">
- Returned to: <stage, or "none">

## Executors

| Stage | Round | Executor | State | Reason (required when skipped) |
|-------|-------|----------|-------|--------------------------------|
| <stage> | <n> | <executor> | <ran or skipped> | <reason> |

## User involvement

Every moment the user entered the flow, and why.

| When | Stage | Why | What the user said or decided |
|------|-------|-----|-------------------------------|
| <timestamp> | <stage> | <reason> | <summary> |

## User corrections

Prompts during the flow, rejected plans, answers to blocks and accepted PR comments.

- <timestamp> - <type> - <correction>

## Left to the user

Requests the flow cannot carry out itself, recorded when the user makes them (a follow-up task with no write access to the task manager, evidence the user chose to leave off a pull request).

- <timestamp> - <what is left, with everything needed to do it>, or "none"

## Deviations

- <deviation, or "none">
