# Bound diff work on and off the main thread

[pi-tool-display](../../README.md) · [Bounded patch generation](../../src/bounded-diff/README.md) · [Diff view](../../src/rendering/diff-view/README.md)

Unified patches are generated in a worker thread, and diff panels compare changed lines inline on the main thread. This decision records why one patch worker serves every extension that loads the module, and how inline comparison stays within an estimated work budget for each panel.

## Problem

Large or pathological sources can stall Pi's terminal. Independently loaded extensions that each kept their own worker would contend for memory and CPU. Diff panels render again on every terminal width change, so synchronous inline comparison runs repeatedly, and `fast-diff` recurses without end on lone UTF-16 surrogates.

## Decision

### Shared patch worker

- `PatchProcessor` in [processor.ts](../../src/bounded-diff/processor.ts) serialises bounded patch work across all consumers, including independently loaded extensions, by storing one shared instance on `globalThis` under `Symbol.for("pi-mono.bounded-diff")` in `processPatch`.

### Inline comparison in diff panels

- Before calling `fast-diff` for a pair, the renderer in [diff-view/index.ts](../../src/rendering/diff-view/index.ts) estimates its comparison cost and skips the pair if the estimate exceeds what remains of the panel's `INLINE_DIFF_WORK_LIMIT` of 250,000 estimated work units, because panels render again on every terminal width change and unbounded synchronous comparison can stall the terminal.
- Before calling `fast-diff`, `lineChanges` uses `.toWellFormed()` to replace each lone surrogate with `\uFFFD`, because `fast-diff` recurses without end on lone surrogates and a single UTF-16 replacement code unit preserves all character offsets.
