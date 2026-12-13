# [pi-todo](README.md) development

- Publish activity through the working-message coordinator (`@pi-mono/libs/working-message`), never directly to Pi.

## Untrusted metadata and snapshots

Model calls and saved session histories are untrusted input.

- Type metadata values as `unknown`, and parse them with `parseTaskMetadata`, which checks depth with an explicit stack before anything recursive, such as `JSON.stringify` or its JSON schema, sees the value.
- Parse and merge metadata through `Object.entries`, a `Map`, and `Object.fromEntries`, never property assignment, so a `__proto__` key stays an own key.
- Escape DEL and C1 controls in displayed metadata; `JSON.stringify` escapes only C0 controls.
- `parseTodoStateSnapshot` bounds the depth and serialised size of the raw `details` before Zod parses them, so fields Zod drops still count and oversized input is never cloned.
- The tool checks field limits on sanitised text, the form it saves, and replay applies the same field and metadata limits, so every snapshot the tool writes also replays.
- Replay catches no errors: session details are JSON, so a later failure is a bug that must surface.
