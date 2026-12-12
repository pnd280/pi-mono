# Bound diff work on and off the main thread

[pi-tool-display](../../README.md)

## Context

Large or pathological sources can stall Pi's terminal. Independently loaded copies of the extension would each start their own worker. Diff panels render again on every width change, and `fast-diff` recurses without end on lone UTF-16 surrogates.

## Decision

- `processPatch` in `src/bounded-diff/processor.ts` stores one `PatchProcessor` on `globalThis` under `Symbol.for("pi-mono.bounded-diff")`, so every loaded copy shares one worker and one 64 MiB queue budget.
- The diff panel in `src/rendering/diff-view/index.ts` estimates each inline comparison and skips it once the panel's `INLINE_DIFF_WORK_LIMIT` of 250,000 work units is spent.
- `lineChanges` passes `toWellFormed()` text to `fast-diff`; one replacement code unit per surrogate keeps character offsets.

## Consequences

Patches wait in a shared queue and can be refused as `queue-full`. Very large changed blocks render without inline highlighting.
