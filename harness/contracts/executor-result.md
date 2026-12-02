# Executor result contract

Every Executor ends its final message with exactly one fenced `executor-result` block.

````
```executor-result
{
  "executor": "<executor name>",
  "status": "done|blocked|ambiguous|stuck",
  "deliverable": "<what was produced, in the format of the Executor card>",
  "evidence": ["<files changed | tests run | problems found | command + result>"],
  "notes": "<anything the Leader needs to know>"
}
```
````

## Field rules

- `status`:
  - `done`: the single responsibility was completed within the received scope.
  - `blocked`: the card says to block (for example a real secret, or a new task comment that changes what was agreed); `notes` states why, and the Leader returns `blocked` to Root.
  - `ambiguous`: something is open to more than one interpretation; the Executor reports it instead of assuming.
  - `stuck`: the Executor cannot proceed; the Leader decides what to do.
- `deliverable`: the output named in the Executor card.
- `evidence`: changed files, tests run, problems found, or command output.
- `notes`: ambiguity or blockage details, or observations for the Leader.

## Common rules for every Executor

- Before writing code, tests or documentation, check whether an ADR exists on that specific topic and follow it.
- Never mention the harness in commits, PRs, code, documentation, comments, ADRs or the task manager.
- Stay inside the received scope.
- Never decide whether the flow advances and never approve own work.
- Never call other agents.
- Report ambiguity or a blockage to the Leader instead of assuming.
