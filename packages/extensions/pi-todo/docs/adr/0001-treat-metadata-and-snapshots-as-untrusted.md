# Treat todo metadata and saved snapshots as untrusted

[pi-todo](../../README.md)

Model calls and saved session histories are untrusted input.

## Problem

Metadata can be nested deep enough to overflow a recursive parser, can contain terminal controls, and can carry a literal `__proto__` key. Saved results can be malformed or oversized and can carry unknown fields that Zod drops. Replay must reject such snapshots without throwing.

## Decision

### Metadata

- The schema types metadata values as `unknown`, and `metadataLimitError` checks depth with an explicit stack before anything recursive, including `JSON.stringify` and `jsonMetadataSchema`, sees the value, so deep input cannot overflow the stack.
- Metadata is parsed and merged through `Object.entries`, a `Map`, and `Object.fromEntries`, never property assignment, so a model-supplied `__proto__` stays an own key instead of changing a prototype.
- Displayed metadata escapes DEL and C1 controls as well, because `JSON.stringify` escapes only C0 controls.

### Replay

- `parseTodoStateSnapshot` bounds the depth and the serialised size of the raw `details` before Zod parses them, so fields that Zod drops still count and oversized input is never cloned.
- Replay applies the tool's field and metadata limits after the same text sanitising as the tool, so every snapshot the tool writes also replays.
- Replay catches no errors: session details are JSON, so a later failure is a bug that must surface rather than silently drop the saved list.
