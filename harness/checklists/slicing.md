# Slicing

Checklist the Slicer applies and the Slice validator checks, in the Task splitter stage. It decides whether a task ships as a single delivery or as ordered slices, and what makes a slice valid. Each slice runs the whole flow on its own (refinement to draft PR) and its PR is stacked on the previous slice's branch.

## Split signals

Split when the task shows one or more of these signals and the slices can each work alone:

- More than one capability or user journey that a user can exercise on its own (for example magic link sign-in and OAuth sign-in).
- More than one external provider or integration, each usable without the others.
- A shared foundation (schemas, configuration, infrastructure, test infrastructure) plus several features on top of it.
- A large expected size: many screens or endpoints, several repositories per capability, or an estimate well above twenty acceptance criteria for the whole task.

The signals are judgment aids, not thresholds: the reason states which ones weighed.

## Keep a single delivery

- The task is one capability or one user journey.
- The parts only work together (no part can be merged and exercised alone).
- The task is already small (a fix, a single screen, a single endpoint, a configuration change).

When in doubt between splitting into slices that do not work alone and a single delivery, keep the single delivery.

## A valid slice

- [ ] End to end: it delivers a behavior a user or a client can exercise, through every layer it needs (data, API, screen, translations, tests).
- [ ] Works alone: merged on top of the earlier slices, the product builds, its tests pass and nothing is left half-wired or unreachable.
- [ ] Split by capability, never by layer: a slice is not "the schemas" or "the screens".
- [ ] Provable: its behavior is proven by tests or commands, at the levels the Definition of Ready requires.
- [ ] Ordered: it depends only on earlier slices.
- [ ] Bounded: its out of scope names what the other slices deliver.

## The setup slice

`00-setup` exists only when two or more slices depend on the same foundation and that foundation can be proven on its own, by a command or a test (for example the e2e infrastructure running an empty journey, or a migration applied and rolled back). Otherwise the first slice that needs the foundation carries it.

The foundation's production code has no production use until a later slice uses it. In planning and in review it counts as used when the breakdown assigns that use to a later slice, and each finding or scenario names that slice. Code no slice of the breakdown uses is still a finding. In the last slice, the review sweeps the whole stack against the original target, so foundation code no slice ended up using is found before the stack is done.

## The breakdown as a whole

- [ ] Every capability of the task is in exactly one slice.
- [ ] Nothing outside the task, the epic or a user answer was added.
- [ ] The order is the stack order: slice `n` branches from slice `n-1` and its PR targets that branch.
