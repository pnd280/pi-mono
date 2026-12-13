# Todo test coverage for maintainers

[pi-todo](../README.md)

## Must not regress

- **Critical, e2e:** A model-issued todo mutation is saved in the session branch, and replaying that branch reconstructs the same tasks and next ID.
- **Critical, e2e:** Nested tool calls can neither discover nor execute `todo`.
- **Critical, unit:** A rejected mutation leaves the tasks and next ID unchanged, including when the result would exceed the snapshot ceiling or the metadata is too deep to inspect.
- **Critical, unit:** Mutating a returned tool result in place cannot change live todo state or later results.
- **Critical, unit:** Replay restores the latest valid todo result on the current branch, or empty state if none is valid; an error result does not replace an earlier valid snapshot.
- **Critical, unit:** A `__proto__` metadata key is stored as an own property, a later `null` removes it, and neither changes any prototype.
- **High, e2e:** Tasks past the first page of `/todos` stay reachable in fullscreen: **PageUp** and **PageDown** page its list and details instead of the transcript hidden behind it, and `/todos` is never an overlay.

## Implementation constraints

The code cannot carry these reasons. Model calls and saved session histories are untrusted input.

- Metadata values are typed as `unknown` and parsed with `parseTaskMetadata`, which checks depth with an explicit stack before anything recursive, such as `JSON.stringify` or its JSON schema, sees the value.
- Displayed metadata escapes DEL and C1 controls; `JSON.stringify` escapes only C0 controls.
- `parseTodoStateSnapshot` bounds the depth and serialised size of the raw `details` before Zod parses them, so fields Zod drops still count and oversized input is never cloned.
- The tool checks field limits on sanitised text, the form it saves, and replay applies the same field and metadata limits, so every snapshot the tool writes also replays.
- Replay catches no errors: session details are JSON, so a later failure is a bug that must surface.
