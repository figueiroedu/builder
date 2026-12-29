# Leader result contract

Every Leader ends its final message with exactly one fenced `builder-result` block. Hooks parse the last such block in the message.

````
```builder-result
{
  "stage": "<leader name>",
  "repo": "<repo dir name or null>",
  "status": "approved|rejected|blocked",
  "deliverable": "<short description + paths>",
  "evidence": ["<command + result | file path | finding ref>"],
  "reason": "<required when rejected/blocked>",
  "user_question": [ { "id": "Q1", "question": "<one question>", "options": ["<option>"], "suggestion": "<recommended option and why>", "source": "<executor that raised it>" } ],
  "return_to": "<leader to return to when rejected, else null>",
  "repos": ["<repositories the rejection concerns, when the stage covers several>"],
  "findings": [ { "id": "<stable id>", "rule": "<criterion, ADR or scenario>", "source": "<executor that raised it, or this Leader>" } ],
  "executors": [ { "name": "<executor>", "state": "ran|skipped", "reason": "<required when skipped>", "round": 1 } ]
}
```
````

## Field rules

- `stage`: the name of the Leader emitting the block.
- `repo`: for a per-repository stage, one of the repositories registered in `state.repos`; otherwise null.
- `status`:
  - `approved`: the stage deliverable is complete and evidence is attached.
  - `rejected`: the work arrived wrong or outside what was agreed; `reason` is mandatory and `return_to` names the stage to return to.
  - `blocked`: the Leader cannot proceed; `reason` is mandatory. When only the user can answer, `user_question` lists every question, so Root asks them all in one round. Otherwise `user_question` is null. `repos` is empty unless a rejection concerns some repositories only.
- `repos`: on a rejection by a stage that covers several repositories, the repositories that must change; Root re-runs only their Engineers.
- `findings`: required when a gate (a Leader with `returns_to` in `harness/flow.json`) rejects; otherwise empty. One entry per blocking finding: `id` names the rule and the place, `rule` is the criterion, ADR or scenario it breaks. The place is the file path, one id per rule per file (for example `ADR-0016:one-act:src/auth/login.service.spec.ts`), never a directory, so a new occurrence in another file is a new finding; for the Plan Analyzer it is the plan section (for example `CA3:no-proof:plan#acceptance-criteria`). When the job carries the previous round's findings, a finding that is the same rule in the same file keeps its earlier `id`; a new finding gets a new one. Ids are unique within a block. `source` is the Executor of the stage that raised the finding, or the Leader itself when it raised it; the hook refuses any other value. It is what lets the evals measure which Executors earn their place.
- `return_to`: one of the stage's allowed returns in `harness/flow.json` (`returns_to`).
- `user_question`: a list of `{id, question, options, suggestion, source}`; `options` and `suggestion` are required whenever the answer is a choice.
- `deliverable`: short description plus absolute paths of what the stage produced. A long deliverable (for example each refinement Executor's output) goes above the block in the message, one section per Executor, so Root can save it.
- `evidence`: required. Each entry is a command with its result, a file path, or a finding reference.
- `executors`: lists every Executor of the stage. Each one is `ran`, or `skipped` with a mandatory reason. There is no silent skip. `round` is the stage round of your job (the `round` field Root gives you, not a count that restarts at 1 in each job), the same for every Executor of the result. An Executor that ran twice (for example the Gap analyzer's pre-check) is listed once per run, each with that round. `name` is exactly the Executor's name in `harness/flow.json`: no label or suffix, such as "gap-analyzer (pre-check)", which the hook refuses.

## Verdict content

- When rejecting, the Leader explains the reason objectively and states what must change.
- Reasons reference a criterion, an ADR or a finding.
- A Leader may return to the previous stage when the work arrives with errors or outside what was agreed. The return goes through Root.
- A Leader never changes scope or acceptance criteria defined during refinement.

## Enforcement

- The hook blocks the end of a Leader when the block is missing, the status is invalid, the reason or evidence is missing, or an Executor is not listed as `ran` or `skipped` with a reason.
- The hook refuses a gate's rejection without `findings`, or with a finding whose `source` is not an Executor of the stage or the Leader.
- After 3 blocks, the result is converted to `blocked` and returned to Root, where it is recorded as a deviation.
- While an Executor the Leader dispatched is still running, the hook blocks the end of the Leader with the names of the running Executors, whatever the message holds. That block does not count toward the 3 attempts: the Leader waits for every Executor and decides on their results, never on a partial set.

## Rejection limits

The hooks count, per gate, from the `findings` of each rejection (limits in `harness/flow.json` `limits`):

- **Stall.** A finding id returned in `stall_attempts` + 1 rounds in a row (it survived `stall_attempts` fix attempts) marks the gate `stalled`.
- **Ceiling.** `rejection_ceiling` rejections of the gate since the user last entered.

Either one holds the stage named in `return_to` until the user enters (a typed prompt or an answer in the question dialog); the gate itself is never held. An approval clears the gate's counts and finding history; a user entry clears the counts of every gate and keeps the history, so a finding that fails again after the user's answer stalls again.
