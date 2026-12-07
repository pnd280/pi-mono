# File mutation capture and patches

[File mutation observation](README.md#behaviour)

## Source capture

- `before` and `after` are [`FileObservation`](source.ts) values. A `ready` observation holds the whole UTF-8 file and preserves BOMs.
- Invalid UTF-8, nonregular, oversized, changed, missing, and unreadable files return a status without text.
- Source reads follow symlinks without permission repair.
- Write pre-reads refuse nonregular files such as FIFOs without blocking.
- Edits reuse Pi's native read, so the source limit bounds the retained text, not the read.
- Size and timestamp checks are not atomic snapshots.

## Outcomes and callbacks

A successful disk write keeps its success outcome even if Pi cancellation or middleware intervenes later. Completion callbacks run outside Pi's mutation queue.

## Patches

- `patch(limits)` accepts `PatchLimits` from [bounded patch generation](../bounded-diff/README.md).
- A valid native edit patch can be reused without applying the source or generation limits, but it must fit the requested patch limit.
- Without a native patch, `patch()` returns `source-unavailable` when either observation is neither `ready` nor `missing`.

## Custom definitions

Use `observeMutationDefinition()` only for an already verified local native definition. Do not apply it to SDK tool overrides or custom tool implementations. Pi's public factories keep control of mutation semantics and queue ordering.
