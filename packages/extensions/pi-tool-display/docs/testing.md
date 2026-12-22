# Tool-display test coverage for maintainers

[pi-tool-display](../README.md)

## Must not regress

### Settings

- **Critical, e2e:** Untrusted project settings are excluded before validation, so an invalid untrusted section cannot disable display.
- **High, e2e:** An invalid global or trusted project section keeps original renderers and disables native observation, even when a later section overrides it.

### Execution

- **Critical, e2e:** Failures in observation callbacks or entry writes never replace a delegated tool result or error.
- **Critical, e2e:** Borrowed arguments, results, and messages stay unchanged through validation, rendering, and redraw.
- **Critical, e2e:** Terminal controls in skill listings never reach the rendered row.
- **Critical, e2e:** Observed native calls keep their construction settings, such as the shell path and command prefix.
- **Critical, e2e:** Only calls with verified native provenance are observed; a lookalike with a `builtin` source label keeps its own execution and saves no facts. A `generic` override stops observation.
- **High, e2e:** The model sees unchanged tool names and schemas, and no tools are registered.
- **High, e2e:** Missing or non-writable private hooks leave startup usable and no partial hooks installed.
- **High, e2e:** **Esc** during a running shell call cancels it, stops its process, and the run summary counts it as `(1 cancelled)`.
- **High, e2e:** A shell card keeps the saved-output path from Pi's last progress update when the call throws, such as on a timeout, and drops it after a later save failure.
- **High, e2e:** When message-end middleware renames a call, its card, observation, and saved facts follow the final tool.
- **High, integration:** Concurrent mutation observations attribute each change to its own call; an aborted mutation writes nothing, and a committed write is reported even if a later abort hides the result.
- **High, integration:** Bounded patch requests refuse oversized sources and patches.
- **High, unit:** Patch parsing accepts only one unified patch within its byte bound, and rejects invalid hunk counts and overlapping ranges.

### Display

- **High, e2e:** No call or failed read is hidden or shown under another target: exploration calls group by their normalised scope across `ls`, `grep`, and `read`, a different scope starts a new group, a failed read counts beside "Explored", and a lone read stays ungrouped.
- **High, e2e:** A collapsed run's tool results never become unreachable: in fullscreen, clicking the summary line, the open run's header, or its `▴ collapse` bar opens or closes the run, and a closed run always reopens.
- **High, e2e:** Expanding a shell card shows the saved output file's preview, or an unavailable notice when the file is gone.
- **High, e2e:** A call never shows a truncated or wrong path: long, spaced, and Unicode targets keep their full name and range at 30 and 160 columns.
- **High, e2e:** No changed text of an edit is cut off: its diff shows side by side at 160 columns and unified at 80.
- **High, e2e:** Pi never stops with its over-wide-line error: in regular mode, target rows at 30 and 160 columns and diff rows at 80 and 160 columns fit the terminal width.

### Saved facts and replay

- **Critical, unit:** `pi-tool-display.call` entries keep only the listed facts and reject patches above the patch limit and records above the record limit, on write and on read.
- **Critical, e2e:** After a fork, a fact saved on another branch, and a reload, replay restores only the selected branch's facts without rerunning tools or rereading mutation targets.
- **High, unit:** A `write` applied although Pi published a failure is saved and replayed as applied, with its observed patch.

### Hooks and disposal

- **Critical, e2e:** A replacement session gets a new collector, and late events or retained callbacks for the replaced one change neither session.
- **High, e2e:** Reload and removal restore only hooks and definitions this extension still owns, and keep wrappers installed later.
- **High, e2e:** A failing row cleanup still restores the other rows and the host hooks, and warns instead of throwing.

## Implementation constraints

The code cannot carry these reasons. The invariants above exercise some of them only in part, so a passing suite does not show that a constraint still holds. Read the section for the code you edit.

### Adapters and rows

- Select an adapter from verified provenance and the parameter structure it reads (types, required fields, strictness), never from a tool name or output text alone, and never from a fingerprint of the whole schema, because provider projection drops bounds and descriptions.
- A throwing adapter callback makes the whole call generic for as long as it keeps that adapter, so no card mixes specialised and generic data.
- Grouped calls and notices stay in their original Pi rows, and `layoutRow` draws row chrome together with its click targets.

### Host hooks

Pi, other extensions, and later reloads wrap the same private methods, in no fixed order, and can keep a wrapper after this extension is disposed.

- The `getRegisteredToolDefinition` hook calls the previous lookup outside its `try`, so errors from Pi or another wrapper propagate; only this extension's own adaptation falls back to the original definition.
- The `handleEvent` hook forwards every event to the collector although `session.subscribe` also delivers it; the collector deduplicates by event object.
- The `bindRowChrome` disposer clears click targets and the cached summary, so a retained `handleMouse` wrapper never acts on an old layout.
- `RowBinding.bindRow` registers the row's release before it calls Pi's `setExpanded`, which can release the row being bound.
- The `renderSessionItems` hook treats a render as a full redraw when `chatContainer.children` is no longer the array that the rows last indexed, because `Container.clear` replaces it and Pi can add notices, such as the compacted-history notice, to a cleared transcript before the redrawn rows.

### Collection

- `DisplayCollectors` serves only the session manager that this runtime's `session_start` announced, because `appendEntry` targets the runtime's session and several runtimes can share a process. Before `session_start`, it accepts any manager.
- While the session streams, `DisplayCollector.reconstruct` keeps the current `DisplaySession`, so a transcript remount never drops in-flight observation.
- `observeNativeDefinition` builds its shell operations, output buffer, and tool definition inside each `execute`, because Pi's shell callbacks carry no tool-call ID to tell concurrent calls apart.

### Saved records and diffs

- A saved reference keeps `messageTimestamp` and `contentIndex` beside `toolCallId`, so its call stays locatable in the tail that compaction keeps.
- Saved write content and created-file patches go through `toWellFormed()`, and a native edit patch is reused only when `isWellFormed()`, because Node replaces lone surrogates when it writes UTF-8 and saved data must match the bytes on disk.
- Pass only `toWellFormed()` text to `fast-diff`; a lone surrogate makes it recurse until the stack overflows.
- `createBoundedPatch` keeps one `PatchProcessor` on `globalThis` under `Symbol.for`, so every loaded copy of the extension shares one worker and one queue budget.
- The diff panel re-renders on every width change, so inline comparisons have a work budget per render (`INLINE_DIFF_WORK_LIMIT`).

## Recheck on a Pi upgrade

No fingerprint, test, or type check covers this reliance on private Pi behaviour.

- `observeNativeDefinition` tells a shell abort from a timeout only by the error messages `aborted` and `timeout:<seconds>` from Pi's local Bash and PowerShell backends.
- `resolveInvocationPath` mirrors where Pi's file tools look first: the path as written, with `~` and `file://` expanded and a leading `@` kept. It does not mirror the spelling variants that Pi tries next (`readCandidates` in `core/tools/path-utils.js`), so a call that Pi resolves only through a variant shows the path as written.
- Nested codemode facts rely on Pi joining a nested call's ID to its caller's as `<caller ID>/<n>`. Transcript call IDs can themselves contain `/`, so `DisplaySession.beginNestedObservation` tries slash-delimited prefixes from longest to shortest.
