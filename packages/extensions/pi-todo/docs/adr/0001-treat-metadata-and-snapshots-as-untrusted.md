# Treat todo metadata and saved snapshots as untrusted

[pi-todo](../../README.md) · [The `todo` tool](../todo-tool.md)

Model calls and saved session histories are untrusted input. This decision fixes how `pi-todo` bounds submitted metadata before recursive parsing, keeps model-supplied `__proto__` keys from changing prototypes, escapes terminal controls in displayed metadata, and bounds the size of snapshots that replay accepts.

## Problem

Metadata can be nested deeply enough to overflow a recursive parser and can contain terminal control characters. It can also carry a literal `__proto__` key, which is kept as ordinary metadata and must not change prototypes. Saved tool results can be malformed or oversized, and can carry unknown fields that Zod drops. Replay must reject malformed or oversized snapshots without throwing, while it still accepts the extra keys that earlier versions stored, within the size limits.

## Decision

### Metadata safety

- `todoInputSchema` types `metadata` as `z.unknown().optional()` so `applyTaskInput` runs the bounded size and depth preflight (`metadataLimitError`) before the recursive `jsonMetadataSchema` parser sees the value.
- For metadata submitted with a mutation, `metadataLimitError` uses an explicit stack to enforce `MAX_METADATA_DEPTH` (8) first, then checks the serialised byte size, so neither `JSON.stringify` nor `jsonMetadataSchema` sees a value deep enough to overflow the stack. For replay, `parseTodoStateSnapshot` checks the version, then rejects `details` nested deeper than `MAX_METADATA_DEPTH + 3` (details at depth 1, `tasks` at 2, a task at 3, its `metadata` at 4) with the same iterative walk. The bound covers the whole value, so unknown or legacy envelope fields nested deeper than that also skip the snapshot.
- Only the raw serialised size check catches errors, so a value that `JSON.stringify` rejects, such as a `BigInt`, skips the snapshot. Errors in later replay steps propagate rather than silently dropping the saved todo list.
- `jsonMetadataSchema` parses plain objects through `Object.entries` and `Object.fromEntries` rather than a plain object schema, so a literal `__proto__` key supplied by the model survives as an own metadata property without altering object prototypes.
- `validateUpdatedMetadata` merges keys in a `Map` and builds the result with `Object.fromEntries` instead of property assignment so a model-supplied `"__proto__"` key is stored as ordinary metadata rather than mutating the merged object's prototype.
- `presentTaskMetadata` formats metadata as a single terminal-safe JSON line truncated to 4,000 characters (a shortened line is not valid JSON while result details keep the stored value unchanged) and escapes DEL and C1 controls (`0x7f` through `0x9f`) as `\uXXXX` because `JSON.stringify` escapes only C0 controls.

### Replay size budgets

- `parseTodoStateSnapshot` measures the serialised size of the raw `details` value against `MAX_SNAPSHOT_BYTES + MAX_DETAILS_OVERHEAD_BYTES` before running `snapshotSchema.safeParse`, so unknown fields that Zod drops still count towards the limit and oversized input is rejected after the depth walk and before Zod clones the snapshot or recursively parses metadata.
