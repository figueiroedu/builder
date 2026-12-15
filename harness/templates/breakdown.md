# Breakdown: <task id> - <title>

## Decision

<single delivery | split into N slices> - <reason, with the signals of harness/checklists/slicing.md that weighed>

## Capability map

| Capability | Source in the task | Repositories | Shared foundation | Size signal |
|------------|--------------------|--------------|-------------------|-------------|
| <capability> | <sentence or comment> | <repos> | <foundation or none> | <screens, endpoints, integrations, estimated criteria> |

## Slices

Omit this section for a single delivery. Slices are in delivery order, which is the stack order: each slice branches from the previous slice's branch and its draft PR targets it. Each slice runs in `runs/<task>.<id>/`.

### <nn>-<slug>

- Objective: <one sentence>
- In scope: <capabilities from the map>
- Out of scope: <what the other slices deliver>
- Repositories: <repos>
- Depends on: <earlier slice ids or none>
- Works alone: <the behavior that can be exercised once this slice is merged, and how it is proven>
