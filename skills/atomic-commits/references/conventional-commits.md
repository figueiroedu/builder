# Conventional Commits reference

These are the defaults of the `atomic-commits` skill. A repository workflow ADR, or the pattern of its latest merged PRs, wins over them.

## Types

| Type | Use when |
| --- | --- |
| `feat` | Adds behavior a user or client can observe. |
| `fix` | Corrects wrong behavior. |
| `refactor` | Changes the structure without changing behavior. |
| `perf` | Improves performance without changing behavior. |
| `test` | Adds or corrects tests only. |
| `docs` | Changes documentation only (README, ADRs, guides, API docs). |
| `style` | Formatting only: whitespace, quotes, lint autofix, import order. |
| `build` | Build system, packaging or dependencies. |
| `ci` | CI configuration and scripts. |
| `chore` | Maintenance that fits nowhere else (tooling config, housekeeping). |
| `revert` | Reverts an earlier commit; the body names the reverted hash and why. |

When a change fits two types, it is usually two responsibilities: split it.

## Scope

The scope names the responsibility affected, as the codebase names it: a module, a bounded context, a package or a layer (`auth`, `payments-api`, `checkout-ui`, `db`). Reuse the scopes already in the history. Never use a task ID, a ticket key or a branch name as scope. Leave the scope out for a change that genuinely spans the whole repository (`style: format with prettier`).

## Breaking changes

Mark them with `!` after the type or scope, and explain them in a footer:

```
feat(payments-api)!: require an idempotency key on payment creation

Duplicate requests created duplicate payments when clients retried after
a timeout. The key lets the API return the original payment instead.

BREAKING CHANGE: POST /payments now returns 400 without the
Idempotency-Key header. Clients must send a unique key per payment.
```

## Splitting a delivery

A delivery that adds payment approval, after the Tester approved, contains a permission helper extracted from the orders module, the approval endpoint, its tests, an import reorganization across the module and an updated API guide.

Bad (one commit per task):

```
feat: PROJ-123 payment approval
```

Good (one commit per responsibility, ordered for the reviewer):

```
style(payments): organize imports
refactor(auth): extract permission check into a route guard
feat(payments-api): add endpoint to approve pending payments
test(payments-api): cover approval permission and state rules
docs(payments-api): document the approval endpoint
```

The mechanical change comes first so it does not hide in the others, the refactor prepares the feature, the feature is isolated for focused review, and tests and docs follow. None of these commits needs to build alone; the pull request does.

## Subject and body

```
fix(checkout-ui): keep the cart total in sync after removing an item

The total was computed from the cached list, so removing the last item
of a category left its price in the total until the page reloaded. It
is now derived from the current cart state.
```

- Subject: what changed, in one direct sentence.
- Body: why, the decision taken, and what the reviewer should look at.
- No task ID, no co-author, no tool credit.
