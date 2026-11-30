---
name: typescript-review
description: "Review TypeScript code"
disable-model-invocation: true
references:
  - ../../_vendored/code-review-expert/SKILL.md
  - ../../_vendored/typescript-advanced-types/SKILL.md
  - ../typescript-taste/SKILL.md
---

# TypeScript review

Use `code-review-expert` as the main skill, `typescript-advanced-types` as the type-system companion, and `typescript-taste` for coding-style guidance.

## Scope and mode overrides

These rules override the companions' scope defaults, review-only mode, confirmation steps, and diff-specific reporting assumptions:

- Use the target supplied by the user or invoking workflow: paths, symbols, features, repository scope, or a Git range. Continue with that target even when the working tree is clean; an empty diff is not a reason to ask for a different target.
- With no supplied target, review staged, unstaged, and non-ignored untracked changes. Ask for a target only when none of those changes exist.
- Explicit audit-only instructions take precedence. Otherwise, implementation requested by the user or authorised by the invoking workflow requires applying evidence-backed, in-scope fixes without repeat approval. Without implementation authorisation, report findings without edits.
- Replace the final implementation-confirmation menu with findings or implementation results. Ask only when a material ambiguity or work outside the supplied authorisation requires a decision; continue independent authorised work.

## Review and report

- Apply `code-review-expert` (subject to the overrides above), `typescript-advanced-types`, and `typescript-taste` over the same scope. Where companions disagree on style, follow established project conventions first, then `typescript-taste`.
- Keep style-only suggestions optional and separate from evidence-backed findings.
- Cross-check runtime assumptions against type contracts and type guarantees against actual behaviour, feeding findings between passes.
- For each defect, find why types, lint, or tests accepted it. Fix that cause within the target, or report it as a finding that names the gap.
- Reconcile into one report, deduplicating findings by root cause. Report the target and actual coverage rather than assuming changed lines. Include runtime and type evidence, applied fixes or proposed changes, exact verification results, and unresolved findings or coverage gaps.
