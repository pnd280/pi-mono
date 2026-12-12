# Pi compatibility for maintainers

[pi-tool-display](../README.md)

> Last verified against Pi 1.10.0 with a source review of the Pi 1.9.1 to 1.10.0 changes (source); the fingerprint check, offline package checks, and the API suite on Linux (automated); and offline tmux runs of the [terminal launcher](validation.md#terminal-launcher) in regular and fullscreen mode (terminal): every launcher prompt, with image reads shown as notices; mouse clicks, modified clicks, and the wheel; **Ctrl+O** mode cycling; `/reload`; replay with `--reuse` and of a print-created history; two TUI mode switches through `/settings`; a resize; the [codemode checks](validation.md#codemode), where the short and failing scripts ran live and on replay in regular mode and on replay in fullscreen mode; and the [pending MCP namespace checks](validation.md#pending-mcp-namespaces) against local stdio MCP servers, live and on replay in both modes. Not covered: user `!` rows that Pi moves into the chat when a run settles; the subagent cards; usage entries from `pi.appendUsage` in a terminal; a physical terminal; suspending with **Ctrl+Z** after a mode switch; an abort that leaves calls of a batch unstarted; the nested-instruction scenarios, the light theme, and the other manual [terminal checks](validation.md); a codemode call that reaches Pi's 60-second wait for a namespace that is still connecting; idle cache-warming and dropped-reasoning notices, which need a live provider; a shell timeout whose background processes outlive the shell; a `bash` result whose full output could not be saved; image protocols, including Kitty image rows in regular mode; a terminal that sets `OSC7577_TOKEN` itself; the Rex terminal; a live `registerToolRenderer` resolver; live MCP services; the randomised probe that parses native `edit` patches with `parsePatch`, which last ran on Pi 1.5.1; shutdown cleanup on **Ctrl+Break** in a Windows console; the Git Bash command transport through an environment variable on Windows; extension loading through case-variant or symlinked paths on Windows; and other platforms.

A _fingerprint_ is a hash of an inspected private Pi method's source. The [host compatibility owner](../src/host/compatibility.ts) exports the inspected Pi version as `inspectedPiVersion`. Host integration follows the [shared provenance and version policy](../../../../.agents/skills/pi-update/references/compatibility-checks.md#host-fingerprints) so recorded wrappers can compose across reload and restoration.

## Contracts to verify

Check each item in the API build and in the installed CLI build.

### Host hooks

Check the recorded predecessors of the hooked private methods with `unwrapHook`.

- [ ] `getRegisteredToolDefinition` returns the renderers that Pi resolves through `session.extensionRunner.resolveToolRenderers`: extension resolvers from `registerToolRenderer`, then built-in renderers on the registered definition.
- [ ] For a registered tool, `resolveToolRenderers(name, () => definition)` returns the resolver renderers, then those of the registered definition, without Pi's built-in renderers.
- [ ] Adapter selection consults no resolver renderers for an unregistered name.
- [ ] Compaction insertion handling uses the current binding.
- [ ] Settle insertion handling uses the current binding for the deferred `!` shell rows that Pi moves into the chat on `agent_settled`.

Adapter selection treats the `resolveToolRenderers` chain as the owner's renderers. Pi uses the same chain for HTML export. Pi's MCP resolver supplies fallback renderers for names that match `^mcp__(.+?)__(.+)$`, but servers register their tools after `/reload` reconstructs rows, and only generic rows can upgrade.

### Settings warnings

- [ ] `SettingsManager.create` stores the global and project settings file paths as strings in `settingsPaths.global` and `settingsPaths.project`, the private field that gives [settings warnings](../src/host/configuration.ts) their file labels.

### Assistant presentation

- [ ] `updateContent` creates direct `Markdown` children only for prose.
- [ ] Those prose children have symmetric `outputPad`.
- [ ] `updateContent` nests thinking in `MouseRegion`.
- [ ] Native Markdown transformers still apply to marked prose.
- [ ] Marked prose stays within the width limit.
- [ ] Thinking creates only group boundaries.
- [ ] Prose and diagnostics create run boundaries.
- [ ] Disposal restores Pi's assistant presentation in the API and installed CLI builds.
- [ ] Streaming completion uses event content indices, not shared mutable partials.
- [ ] Pi rebuilds the row after it records the event.

The `updateContent` [fingerprint](../src/host/assistant.ts), which host binding, thinking, and prose markers rely on, is checked at installation. A mismatch triggers the [assistant presentation fallback](../README.md#pi-version-fallbacks).

### Mode cycling

- [ ] `toggleToolOutputExpansion` only negates `toolOutputExpanded` through `setToolsExpanded`.
- [ ] `setToolsExpanded` updates the header, loaded resources, chat rows, and pending rows before `showStatus`.
- [ ] `getStartupExpansionState` reflects `--verbose`.
- [ ] `showStatus` reuses the native status row.
- [ ] `collapsedMode` sets the starting mode and the mode after a programmatic collapse from `verbose`.

The two expansion methods and their called-only private dependencies, `getStartupExpansionState` and `showStatus`, are fingerprinted. `getStartupExpansionState` sets the initial expansion. A mismatch disables only mode cycling, with the [fallback that the README describes](../README.md#pi-version-fallbacks).

### Row chrome

[Row chrome](../GLOSSARY.md#transcript-structure), which [row-layout.ts](../src/host/row-layout.ts) draws, needs these contracts:

- [ ] `ToolExecutionComponent.render` draws a margin, then `selfRenderHeight` rows, then images.
- [ ] Self-rendered rows get no `outputPad` padding from Pi.
- [ ] `handleMouse` subtracts the margin before routing to renderer slots, whose regions call `setExpanded`.
- [ ] Fullscreen `click` events report held Shift, Alt, and Ctrl.
- [ ] Native image components are still public `Image` children.

Without Pi's padding, cards keep their own layout. The modifier flags let cards ignore modified clicks. Because images are `Image` children, width constraints keep Pi's IDs, conversion, caching, and reserved rows.

On a mismatch of the `render` or `handleMouse` [fingerprints](../src/host/compatibility.ts), rows keep Pi's chrome (groups keep margin rows), with the [summary-row fallback](../README.md#pi-version-fallbacks).

### Native tools

- [ ] Wrapped [native tools](../src/host/native-tools/README.md) keep their provenance.
- [ ] The local Bash and PowerShell backends reject an abort with an `Error` whose message is `aborted`, and a timeout with `timeout:<seconds>`.
- [ ] Reload activates newly added `defaultTools`.
- [ ] Reload keeps existing active tools when defaults are removed.
- [ ] Reload wraps surviving observers exactly once.

### Native observation

- [ ] `createEditToolDefinition` and `createWriteToolDefinition` call the injected `readFile` and `writeFile` operations of the shared [file mutation](../src/file-mutations/README.md) source capture inside Pi's per-path mutation queue, and keep the queue locked until an in-flight operation settles after an abort.
- [ ] Pi's native `edit` results still supply one unified patch that [`parsePatch`](../src/patch.ts) accepts.
- [ ] A nonzero Bash exit resolves an error result with its exit code.
- [ ] Cancellation and timeout stay distinct.
- [ ] Session-scoped collection of [native observation](../GLOSSARY.md#interpretation) runs in TUI, RPC, print, and JSON modes, independently of row mounting.

### Nested execution

- [ ] Calls of Pi's built-in [codemode](../src/adapters/builtin/codemode/README.md) and [MCP](../src/adapters/builtin/mcp/README.md) tools get their dedicated cards.
- [ ] Child execution events create no transcript rows, orphan [saved call entries](../GLOSSARY.md#interpretation), or duplicate summaries.
- [ ] Only persisted parent calls own replay rows.
- [ ] MCP tools discovered through codemode keep built-in provenance.
- [ ] MCP tools discovered through codemode keep their unsanitised identity in details, including normalised namespaces and collision-suffixed names.
- [ ] Selection doesn't depend on direct exposure or on decoding names.
- [ ] A codemode call into an MCP namespace that is still connecting gets a running `details.calls` record with the ID `<toolCallId>/?` while it waits.
- [ ] When codemode dispatches that call through `ctx.executeTool()`, its record takes the registered tool name, and when the call returns, the ID `<toolCallId>/<n>`.
- [ ] A pending call that fails or is cancelled before dispatch keeps the ID `<toolCallId>/?`, with status `error` or `cancelled`, an `error`, and a `durationMs`.
- [ ] A pending call's `durationMs` includes its wait for the namespace.
- [ ] The tool result's `nestedCalls` records up to the first 256 calls that enter `ctx.executeTool()`, before validation or execution, and times each from that point. It omits calls that never entered, and marks the record incomplete when it drops calls beyond that count.
- [ ] Discovery calls create no `details.calls` record. `api({ query })` returns text that names the namespaces it did not search because they are still connecting, and `searchTools()` returns an array of matching tools.

The [codemode adapter](../src/adapters/builtin/codemode/contract.md) builds its call list from `details.calls` alone, so a pending call's displayed time includes the wait and can exceed its duration in `nestedCalls`.

### Transcript

- [ ] Pi's public `sessionEntryToContextMessages` converts appended custom messages before boundary detection.
- [ ] Visible notices and boundary custom messages from other owners split groups and runs.
- [ ] This extension's instruction notices and skill listings split groups but not runs, as [notices in runs](presentation.md#notices-and-todo-calls-in-runs) describes.
- [ ] Invisible metadata, hidden messages, and context edits split nothing.
- [ ] Row ownership survives replay slices around boundary compaction summaries.
- [ ] Facts replay only for matching calls on the selected branch.
- [ ] Timestamp associations refresh after appends, branch changes, and resets.
- [ ] Replay never runs tools or observes files again.
- [ ] Public listeners receive a tool result's `message_end` after extension replacement and before Pi appends the result entry, so call entries precede their results.
- [ ] Copies and forks keep the IDs of assistant-message entries, and the order of call entries and their tool results.
- [ ] Session changes and shutdown discard pending saved-output reads.
- [ ] Quit and session changes abort the active run and wait for it to settle before `session_shutdown`.
- [ ] `reload()` rejects during a run or a compaction.
- [ ] `tool_execution_end.durationMs` reports the completed `execute()` duration when the tool ran.
- [ ] A saved `toolResult` keeps that `durationMs`.
- [ ] `ToolRenderContext.durationMs` supplies the final result's duration and is undefined for partial results.

[session.ts](../src/transcript/session.ts) and [saved-calls.ts](../src/transcript/saved-calls.ts) implement these contracts. The [lifecycle](../../../libs/src/lifecycle/coordinator.ts) shutdown revoke stops collection without awaiting. Call facts are [saved only with Pi's final result](recording.md#session-history), so they depend on the quit, session-change, and `reload()` contracts above.

### Extension notifications

- [ ] `showExtensionNotify` preserves `ctx.ui.notify` arguments and return values.

### Nested-instruction messages

- [ ] `registerMessageRenderer` supplies the expansion state to the [nested-instruction adapter](../src/adapters/pi-nested-instructions/README.md).
- [ ] `registerMessageRenderer` keeps the message identity across rebuilds.
- [ ] In fullscreen, `MouseRegion` receives header-relative clicks.
- [ ] Pi's global tool-output expansion updates custom messages.
- [ ] `CustomMessageComponent` uses public `Container` rendering and mouse routing, with one leading `Spacer(1)` followed by the supplied component.
- [ ] `layoutRow` moves the trailing run control after the last instruction notice or skill listing, keeping header-relative clicks.
- [ ] Notices and skill listings render from live `message_start` and `entry_appended` events, on replay, and as standalone rows.
- [ ] Reload and removal replace the renderer registry without changing stored content.

### Adapters

- [ ] [Adapters](adapters.md#recognise-tool-contracts) still match their tools on provenance and schemas, including for MCP consumers.
- [ ] Pi tool metadata still supplies the source and path forms that [`registeredBy`](../src/adapters/provenance.ts) recognises.
- [ ] Adapters still handle cancellation, saved-output references, and image ownership in Pi's results.
- [ ] `validateToolArguments` is still a public `@earendil-works/pi-ai` export that clones its input.
- [ ] `validateToolArguments` still removes optional nulls that the schema rejects, and converts values to the schema.
- [ ] Pi's execution still validates with `validateToolArguments` after `prepareArguments`.
- [ ] `tool_call` handlers still receive the validated copy.
- [ ] Saved assistant messages and `tool_execution_start` still carry the raw arguments.
- [ ] Pi's public `formatReadLineRange` returns an empty string when both values are missing or `null`, or when a value is malformed.
- [ ] Pi's own read renderer uses `formatReadLineRange`, as read targets do.

The `validateToolArguments` items keep [callback arguments](adapters.md#callback-arguments) true.

## Limitations

- Row and assistant fingerprints also guard the tool-row and assistant child layouts that display changes; the custom-message layout is checked under [nested-instruction messages](#nested-instruction-messages).
- When a `message_end` handler changes a streamed call from a tool that this extension displays to one that keeps its original renderer, or the reverse, the row keeps the rendering it had while streaming.
- The host hooks belong to one extension runtime per process: a second runtime replaces the first one's hooks. Until Pi announces a session with `session_start`, collection accepts any session manager; after that, it ignores every other one.
- In Pi 1.5.1 to 1.10.0, `renderSessionItems` takes `(items, messageMeta, options)`. `messageMeta` maps each message object to its saved entry ID and timestamp, and Pi passes them to `addMessageToChat`. The reconstruction wrapper forwards every argument and the same item objects, so these lookups still match, and the `addMessageToChat` wrapper forwards its options unchanged.
- In Pi 1.5.1 to 1.10.0, `handleEvent` moves the user's deferred `!` shell rows from the pending-message area into the chat on `agent_settled`. The `handleEvent` wrapper sets a boundary before each row that Pi inserts during `agent_settled` or `compaction_end`.
- In Pi 1.5.1 to 1.10.0, a TUI quit during a run stops the terminal, then cancels the run and waits for it to settle, then emits `session_shutdown`. A warning that the extension raises while that run settles goes to a Pi notification, which the stopped terminal never draws, instead of to stderr.
- In Pi 1.5.1 to 1.10.0, `addCacheWarmingUsage` adds a repeated warming cost to the previous notice while that notice is the last chat row and has the same note. Pi inserts no row then, so the insertion observer sets no boundary.
- In Pi 1.5.1 to 1.10.0, `ToolExecutionComponent.updateArgs` records partial arguments and requests a render. The next `render` applies the latest arguments unless another method refreshes the row first. Summary chrome skips Pi's `render`, but `invalidate`, `setExpanded`, execution start, argument completion, and result updates can still refresh the row.
- In Pi 1.5.1 to 1.10.0, `updateContent` reuses its prose and thinking `Markdown` instances across updates through a private slot list. Prose decoration wraps those instances in new children and leaves the slots unchanged. With an empty hidden-thinking label, Pi omits hidden thinking runs and their spacers itself; thinking suppression then finds fewer regions than runs and changes nothing.
- In Pi 1.5.1 to 1.10.0, regular mode strips the OSC 133 markers that assistant and user rows add to their first line. Prose decoration wraps only `Markdown` children, so the markers stay at the start of the row.
- In Pi 1.5.1 to 1.10.0, tool render contexts and message and entry renderer options supply `keyText` and `keyHint`, and the subagent result renderer forwards them. Card expansion hints use the render context's `keyText` and omit the shortcut when `app.tools.expand` has no key. The mode-cycling warning still imports `keyText`. Pi's extension loader resolves that import to the host copy, as the host hooks also require.
- In Pi 1.4.0 to 1.10.0, `registerToolRenderer` can replace only the lookup hook, not the row, expansion, thinking, reload, or event hooks. The extension keeps its lookup hook because Pi also calls resolvers for HTML export, resolvers run in extension load order, and a resolver receives no host to claim the row's call.
- In Pi 1.5.1 to 1.10.0, a shell timeout status also names the shell's exit code when the shell exited but its background processes kept writing output until the timeout. The [native adapter](../src/adapters/native/README.md) styles that whole status as Pi's trailer. The observed fact stays a timeout without an exit code.
- In Pi 1.5.1 to 1.10.0, `edit` diffs only the lines around each replacement, so `details.patch` can align runs of repeated lines differently from a whole-file diff. When its hunks differ from the observed patch, the extension saves its own patch, as [session history](recording.md#session-history) describes.
- In Pi 1.5.1 to 1.10.0, a codemode script that cannot get a worker fails with Pi's `Script failed` header and empty `details.calls`.
- In Pi 1.6.0 to 1.10.0, each call that starts after an abort gets an `Operation aborted` error result without argument preparation, validation, or `tool_call` handlers, and Pi still emits its `tool_execution_start` and `tool_execution_end`. Its card reads cancelled, and the extension saves a cancellation fact for replay.
- In Pi 1.6.1 to 1.10.0, a truncated `bash` result whose full output could not be saved has `details.fullOutputError` instead of `details.fullOutputPath`, and its trailer ends with `Could not save the full output: <reason>` instead of `Full output: <path>`. The [native adapter](../src/adapters/native/README.md) styles both trailers. Progress updates can name the path before the file closes. [Output paths](presentation.md#output-paths) describes how the card treats that path, and [native tools](tools.md#native-tools) describes the warning.
- In Pi 1.8.0 to 1.10.0, `handleEvent` requests a render for every `usage` entry that `entry_appended` reports, and adds a chat row only for cache warming. A `pi.appendUsage` entry with a kind other than `cache_warm` inserts no chat row, so it splits no group. The separate `addCacheWarmingUsage` hook observes any notice row that Pi inserts.
- Recheck the [image-row limitation](validation.md#platform-limitations) for finalised-message image updates against each new Pi version. Compare live and replay, with and without this extension.

A Markdown transformer changes only Markdown text, not padding, the prose marker, or thinking rows. No public API replaces a private hook yet:

| Private hook                                                                                                                   | Parity                                                      | Public API that Pi would need                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `getRegisteredToolDefinition`                                                                                                  | Partial, through `registerToolRenderer`                     | A row-scoped renderer resolver that receives the host and call, is not used for HTML export, and has a set order |
| `renderSessionItems`, `handleEvent`, and `addMessageToChat`                                                                    | None                                                        | Transcript row lifecycle events with the component and entry ID, and a row-group or layout API                   |
| `maybeShowThinkingDropNotice`, `addCacheMissNotice`, `addCacheWarmingUsage`, `addCustomEntryToChat`, and `showExtensionNotify` | None                                                        | An event for each visible chat insertion that includes the notice kind                                           |
| `toggleToolOutputExpansion`, `setToolsExpanded`, `getStartupExpansionState`, and `showStatus`                                  | Partial, through `ctx.ui.setToolsExpanded` (on or off only) | A tool-output mode API or a Ctrl+O override, the initial `--verbose` state, and a transient status-line update   |
| `switchTuiMode`                                                                                                                | None                                                        | A TUI mode-change event                                                                                          |
| `updateThinkingBlockVisibility`                                                                                                | None                                                        | A thinking-visibility change event                                                                               |
| Row `render`, `handleMouse`, and `invalidate`, and `Image.render`                                                              | None                                                        | A row chrome or decorator API for margin, height, mouse offset, and image width                                  |
| `setExpanded` on each row                                                                                                      | None                                                        | An expansion-change callback on `ToolExecutionComponent` that names the source of the change                     |
| `updateContent`                                                                                                                | None                                                        | An assistant message decorator or renderer API                                                                   |
| `_buildRuntime` and `_refreshToolRegistry` in [native tools](../src/host/native-tools/compatibility.ts)                        | None                                                        | A hook that wraps or observes built-in tool definitions at construction and reload and keeps their `sourceInfo`  |
| Reads of `settingsPaths` in [settings warnings](../src/host/configuration.ts)                                                  | None                                                        | A read-only API for the global and project settings file paths                                                   |

## Coverage notes

- No automated test covers discovery through the real built-in MCP extension, including codemode discovery, pending namespaces, deferred exposure, normalised namespaces, collision-suffixed names, and original identities.
- No automated test covers rows that Pi inserts on `agent_settled`, a cache-warming notice that Pi extends in place, or the shell timeout status that names the shell's exit code.
