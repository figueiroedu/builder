# Job contract

Part of the `prompt-engineering` skill: these are the fields every job prompt carries; `SKILL.md` covers how to write them and `templates.md` shows the layout.

A job is the unit of work handed from one layer to the layer directly below it. Root hands jobs to Leaders; Leaders hand jobs to Executors. Each layer only talks to the layer directly below and only returns results to the layer directly above. Returns between Leaders always go through Root.

## Job from Root to a Leader

- `task`: the normalized task ID (the name of `runs/<task>/`) and the task link.
- `stage`: name of the Leader receiving the job.
- `repo`: repository directory name when the stage runs per repository, otherwise null.
- `repos`: every repository of the task, each with its absolute main checkout path, absolute worktree path (once created), absolute baseline worktree path (`<repo>@<target>`, read-only) and target branch. Stages that cover every repository run one Executor job per repository.
- `input`: the deliverable of the previous stage, by absolute path (`runs/<task>/…`), plus only the short excerpts needed to validate it. In refinement this includes the saved Executor deliverables in `runs/<task>/refinement/` and the user's answers. For a gate's Leader on a round after its own rejection, it also carries that rejection's `findings` (`id` and `rule` only), so the Leader keeps the `id` of a finding that is the same rule in the same file (the plan section, for the Plan Analyzer); nothing else of the earlier verdict, except the previous verdict of the Plan Analyzer and of the Reviewer.
- `plan`: absolute path to the main plan (`runs/<task>/plan.md`) once it exists.
- `spec`: absolute path to the repository spec (`<main checkout>/specs/<task>.md`) when the stage is per repository; for stages over every repository, the list of spec paths.
- `notes`: absolute paths to run notes a stage needs, such as `runs/<task>/security-notes.md` for the Task finisher.
- `return_reason`: when the stage is re-run after a rejection or a user answer, the full reason or answer, tied to a criterion, an ADR, a finding or a question ID. Otherwise null.
- `round`: current round number for the stage. For the Plan Analyzer, also its round within the current planning cycle, next to it (`4 (cycle round 1)`); a cycle restarts each time the plan returns to the Feature refiner for a reason other than a Plan Analyzer rejection, and on its first round `return_reason` says what reopened planning.
- `resume`: when the stage resumes after a pause (for example a manual login), what is already done and what remains. Otherwise null.
- `slice`: in a split task, the slice id, its position (`<n> of <N>`), the parent run and the absolute path of the parent's `breakdown.md`; the `task` is then the slice run (`<task>.<slice>`) and every repository's target is the previous slice's branch where one touched it. From the second slice on, `repos` already lists the repositories the earlier slices touched, each with the baseline worktree at the previous slice's branch, which the refinement reads instead of the main checkout. Otherwise null.

## Job from a Leader to an Executor

- `objective`: what the Executor must achieve.
- `scope`: files, repositories, criteria or scenarios the Executor may touch or inspect, and nothing beyond.
- `acceptance`: acceptance criteria or scenario IDs the result is measured against.
- `inputs`: the outputs of earlier Executors that this Executor receives, as named on its card, by absolute path or short excerpt.
- `changed`: for review, security and test Executors, the list of files changed in the repository (`git status --porcelain` plus `git diff --name-status <target>...HEAD` in the worktree), since the Engineer does not commit.
- `rules`: the ADRs and patterns already identified as relevant, with references.
- `plan`: for the Engineer's and the Reviewer's Executors, the absolute path of the main plan next to the spec, since the text of the criteria lives only in the plan.
- `round` and `return_reason`: on a re-run of an Engineer Executor, the round and the full reason being addressed; otherwise null. Review, security and test Executors never receive previous verdicts or findings, even when their Leader received the previous findings.

## Job from Root to the Harness improver

- `task`: task manager ID or link.
- `run`: path to `runs/<task>/` (log, report, plan, state, events, refinement, security notes). For a split task, the parent run plus the path of every slice run.
- `outcome`: how the flow ended: draft PRs (with links) or blocked at a stage (with the reason).

## Rules

- Every path in a job is absolute. Specs and evidence live in each repository's main checkout (`specs/` is excluded from git and is not copied into worktrees); code changes live in the task worktree.
- A Leader validates its input before starting. If the input is missing or invalid, the Leader returns `blocked` with the question, or `rejected` with the reason and the stage to return to.
- Every job states objective, scope and acceptance criteria. Executors do not widen scope on their own.
- Return reasons are objective and complete, and always reference a criterion, an ADR or a finding.
- The harness is never mentioned in anything that leaves the flow: commits, PRs, comments, code, documentation, ADRs or the task manager.
