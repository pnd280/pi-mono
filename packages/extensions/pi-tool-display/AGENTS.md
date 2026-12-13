# [pi-tool-display](README.md) development

## Constraints

- Keep all private Pi access under `src/host/`.
- Presentation never changes tool execution: a wrapped native `execute()` forwards its arguments and returns Pi's result or error unchanged, and observation work in it must not throw.
- Adapters and renderers must not run tools, read files, persist data, change model context, or modify borrowed arguments and results.
- Select an adapter only from verified provenance and the parameter structure it needs (types, required fields, strictness); never from tool names or output text alone, and never by fingerprinting a whole schema, because provider projection drops bounds and descriptions.
- A throwing adapter callback makes the whole call generic for as long as it keeps that adapter; never mix specialised and generic data in one card.
- Grouped calls and notices stay in their original Pi rows. Draw row chrome and its click targets together in `layoutRow` (`src/rendering/row-layout.ts`).
- Keep diagnostics and images attached to their source call in every mode.

## Host hooks

Pi, other extensions, and later reloads also wrap the hooked private methods, in no fixed order, and can keep a wrapper after this extension is disposed.

- The `getRegisteredToolDefinition` hook (`src/host/install.ts`) calls the previous lookup outside its `try`, so errors from Pi or another wrapper propagate; only this extension's own adaptation falls back to the original definition.
- The `handleEvent` hook forwards every event to the collector although `session.subscribe` also delivers it; the collector deduplicates by event object.
- The `bindRowChrome` disposer (`src/host/row-layout.ts`) clears click targets and the cached summary before it restores hooks, so a retained `handleMouse` wrapper never acts on an old layout.
- `RowBinding.bindRow` (`src/host/rows.ts`) registers the row's release before it calls Pi's `setExpanded`, which can release the row being bound.

## Collection

- `DisplayCollectors` writes only to the session manager announced by this runtime's `session_start`, because `appendEntry` targets the runtime's session and several runtimes can share a process. Before `session_start`, it accepts any manager.
- While the session streams, `DisplayCollector.reconstruct` keeps the current `DisplaySession`, so a transcript remount never drops in-flight observation.
- `observeNativeDefinition` builds its shell operations, output buffer, and tool definition inside each `execute`, because Pi's shell callbacks carry no tool-call ID to tell concurrent calls apart.

## Saved records and patches

- A saved reference (`src/contracts.ts`) keeps `messageTimestamp` and `contentIndex` beside `toolCallId`, so its call stays locatable in the tail that compaction keeps.
- Saved write content and created-file patches go through `toWellFormed()`, and a native edit patch is reused only when `isWellFormed()`, because Node replaces lone surrogates when it writes UTF-8 and saved data must match the bytes on disk.

## Diff work

- `createBoundedPatch` (`src/bounded-diff/index.ts`) keeps one `PatchProcessor` on `globalThis` under `Symbol.for("pi-mono.bounded-diff")`, so every loaded copy of the extension shares one worker and one queue budget.
- The diff panel re-renders on every width change, so it spends at most `INLINE_DIFF_WORK_LIMIT` estimated work units on inline comparisons per render.
- Pass only `toWellFormed()` text to `fast-diff`; it recurses without end on lone surrogates.

## Unfingerprinted Pi behaviour

- `src/observation/native.ts` tells a shell abort from a timeout only by the error messages `aborted` and `timeout:<seconds>` from Pi's local Bash and PowerShell backends.
- Nested codemode facts rely on Pi joining a nested call's ID to its caller's as `<caller ID>/<n>`. Transcript call IDs can themselves contain `/`, so `DisplaySession.beginNestedObservation` tries slash-delimited prefixes from longest to shortest.
