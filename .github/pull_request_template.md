<!--
Describe the change in terms of the harness only: no organization, product
repository, task ID or run detail, and no AI attribution lines.
Run evidence stays in the local run folder and is never pasted here.
-->

## What changed

<!-- One bullet per change: what the harness does now. -->

## Why

<!-- The behavior that motivated the change and what it cost the flow. -->

## What to look at

<!-- Risks, trade-offs, dependencies on other pull requests and what this one leaves out. -->

## Validation

- [ ] `node scripts/validate-harness.mjs`
- [ ] `node --test tests/hooks.test.mjs`
- [ ] `node scripts/diagram.mjs` and `node scripts/sync.mjs` leave no file changed
