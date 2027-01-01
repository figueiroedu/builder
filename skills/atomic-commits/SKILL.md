---
name: atomic-commits
description: Turns a set of changes into atomic Conventional Commits in the Builder flow. This skill should be used every time a Builder agent creates a commit (Committer, Conflict resolver, Harness improver, builder-config), to split the changes by responsibility, order them for review and write each message as one direct English sentence with the details in the body, never attributing anything to the harness.
---

# Atomic commits

Commits exist to make the code review easy. Each commit carries one responsibility, small enough to be read in one go. A commit does not need to build or pass the tests on its own (the pull request is what must build), but it does go through the repository's commit hooks, which usually means lint. Commits are tied to a responsibility, never to a task; the task is linked in the pull request.

## Precedence

The repository decides first. A workflow ADR (commits, branches) wins over everything in this skill, then the pattern of the latest merged PRs, then the existing history. If the repository defines its own format, types, scopes, language or task references, follow it.

These rules are never overridable, because the flow enforces them:

- No attribution: no `Co-authored-by`, no "Generated with", no 🤖, no trailer that credits a tool.
- No mention of the harness, the model, the agents or any assistant in a product repository (subject, body or footer).
- In the Builder repository, no run detail: the body explains the harness behavior and the reason in general words, never a product, repository, task, run, slice, library, version, ADR number or the user's words.

## Workflow

1. **Read the repository rules.** Look for the workflow ADRs and read the commit messages of the latest merged PRs (`git log --format='%s%n%b' -n 30 <target branch>`). Note anything that changes the defaults below.
2. **Inspect what is in scope.** Run `git status` and `git diff`. If something is already staged that you did not stage, do not touch it and do not commit over it: stop and report it, because a commit takes everything in the index. Never stage `specs/`.
3. **Group by responsibility.** Each group has one reason to change: one refactor, one behavior, one set of tests, one documentation update. A mechanical change, such as formatting or organizing imports, is one commit even when it touches many files. When a single file mixes responsibilities, split it by hunks: `git diff <file> > /tmp/<name>.patch`, keep only the hunks of the current group, then `git apply --cached /tmp/<name>.patch`. `git add -p` is interactive and not available.
4. **Order for the reviewer.** Order the groups by context, risk and the reading flow: preparation and refactors first, then the core change, then tests, then documentation. Isolate the risky part so it can be reviewed with full attention.
5. **Write each message** with the conventions below and `references/conventional-commits.md`.
6. **Commit with the hooks on.** Stage only the group's paths or patch, so the index holds exactly that group, and commit with `git commit -F <message file>` (so the body keeps its line breaks), in a separate command from the staging, so the staged files can be checked first. The repository's commit hooks always run: avoid `--no-verify`. Each commit normally has to pass lint; building on its own is required only when the repository's hooks or ADRs say so. When a commit fails the hooks because the split separated things that only pass together, merge those groups into one commit instead of skipping the hooks. Never amend a commit you did not create.
7. **Verify.** Read back what you created (`git log --format='%h %s%n%b' -n <count>`) and check every commit against the checklist. Report the list of commits (message and what each contains) in your result block.

## Default conventions

They apply when the repository does not define otherwise.

```
<type>(<scope>): <subject>

<body>

<footer>
```

- **Type**: a Conventional Commits type (`feat`, `fix`, `refactor`, `perf`, `test`, `docs`, `style`, `build`, `ci`, `chore`, `revert`), lowercase.
- **Scope**: the module or responsibility affected (`auth`, `payments-api`, `checkout-ui`), lowercase. Never a task ID. Omit it when the change has no single area.
- **Subject**: one direct sentence in English, imperative mood ("add", not "added"), lowercase start, no final period, at most 72 characters including type and scope. It says what changed.
- **Body**: the other details in English: why the change was needed, decisions and trade-offs, impacts and what the reviewer should look at. Separated from the subject by a blank line, wrapped at 72 characters. Omit it only when the subject says everything.
- **Footer**: only for `BREAKING CHANGE: <what breaks and how to migrate>` (or `!` after the type or scope). No task ID, task link or `Refs:` line.

## Checklist

- [ ] Each commit has one responsibility, and no commit is giant unless it is mechanical.
- [ ] Type and scope describe the change; the scope is a responsibility, not a task.
- [ ] The subject is one English sentence, imperative, at most 72 characters, without a final period.
- [ ] The body explains the why when the subject is not enough.
- [ ] The repository's workflow ADRs and PR pattern were followed where they differ from these defaults.
- [ ] No attribution trailer and no mention of the harness, the model, the agents or any assistant.
- [ ] Nothing under `specs/` was committed, and changes staged by someone else were left untouched.
- [ ] Every commit ran the repository's hooks (no `--no-verify`).
- [ ] The order reads well for a reviewer.

## References

- `references/conventional-commits.md`: the types and when to use each, breaking changes, how to pick the scope, and examples of splitting a delivery by responsibility.
