---
name: audit-reusability
description: Find verified API substitutions and shared contracts that reduce maintenance.
disable-model-invocation: true
---

# Reusability audit

Audit only unless implementation is requested. Paths, staged changes, or a category narrow the scope; otherwise, review the workspace excluding dependencies and generated files.

## Workflow

### 1. Map scope and contracts

Inspect staged, unstaged, and untracked work to preserve unrelated changes. Inventory implementations, consumers, and tests, including utilities, libraries, extensions, UI, fixtures and providers, and handwritten API types. Establish documented contracts and import boundaries for every in-scope area, and record material exclusions.

Read each applicable reference, including overlapping categories, and record the categories that apply to each area:

| Candidate                                                          | Reference                                                          |
| ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Reuse or extraction across workspace consumers                     | [Workspace code](references/workspace-code.md)                     |
| Local behaviour or types overlapping platform or dependency APIs   | [Public APIs](references/public-apis.md)                           |
| Helpers, types, fixtures, providers, or TUI overlapping Pi         | [Pi APIs](references/pi-apis.md), in addition to public API checks |

### 2. Verify candidates

Read local implementations, alternatives, consumers, tests, and documentation. Search by behaviour as well as names, then inspect likely matches in context. Apply the category checks. Give every candidate a consumer map, contract comparison, replacement or extraction location, and evidence, or an explicit missing-evidence entry.

Resolve material uncertainty with focused offline probes using disposable state and no inherited real credentials.

### 3. Classify findings

| Classification       | Criterion                                                                                                            |
| -------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Direct substitution  | A verified API preserves contracts and removes duplication without compensating complexity.                          |
| Shared extraction    | Actual consumers need a common contract unavailable elsewhere; extraction preserves policy and ownership boundaries. |
| Conditional refactor | Adoption requires behaviour, policy, integration, or dependency changes; name the required decision.                 |
| Keep local           | Code already composes shared APIs, adds required behaviour, or lacks a useful replacement or common contract.        |
| Unresolved           | Evidence is insufficient to confirm the candidate.                                                                   |

Classify every candidate with evidence. Record one finding per cause with category, classification, priority, local and replacement `path:line` locations, symbols and imports, consumers, behavioural differences, maintenance benefit, required decisions, and evidence (distinguishing performed checks from missing checks or uncertainty). For extraction, include sources, proposed contract, and destination. For audit-only work, proceed to reporting.

### 4. Apply requested changes

Implement the authorised direct substitutions and shared extractions. Update every affected consumer, and leave conditional refactors as decisions. Report blocked changes as incomplete.

### 5. Report

Report prioritised findings or changes, scope and exclusions, important keep-local decisions, and remaining uncertainty. Unreviewed areas and unverified contracts remain visible rather than implied complete.
