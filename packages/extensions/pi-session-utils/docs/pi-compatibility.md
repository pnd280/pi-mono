# Pi compatibility for maintainers

[pi-session-utils](../README.md)

> Last verified against Pi 1.8.0 with the package checks, offline tests of API and process startup, persistence, naming, and title requests, and a source review of the Pi 1.7.0 to 1.8.0 changes to session management, startup, the session runtime, model fallback diagnostics, `/resume`, and `/import`. Not covered: offline payload probes for per-level sampling and routed title budgets, title quality with live providers, `/sesh persist` after its working directory is removed, and manual checks of the session picker.

## Checklist

Session replacement must preserve saved data and parent links while giving naming callbacks a fresh context.

### Persistence

[Persistence](../src/persist.ts):

- [ ] `SessionManager.create()` in `core/session-manager.js` allocates a header and path without creating the directory.
- [ ] `getBranch()` in `core/session-manager.js` returns the active path in order, including `usage` entries.
- [ ] Pi can reopen the resulting JSONL and keep appending to it.
- [ ] `getSessionName()` reads the latest session-wide metadata, including an explicit clear, even when it is outside the active branch.
- [ ] `getLabel()` reads the latest label of an entry, including an explicit clear, even when it is outside the active branch.
- [ ] The saved snapshot keeps that name, those labels, and any existing `parentSession`.

### Commands

[Commands](../src/commands.ts):

- [ ] `isIdle()` reports active runs and other busy states, so persistence and child creation can reject them at once.
- [ ] `switchSession()` and `newSession({ parentSession })` supply a fresh `withSession` context.
- [ ] `switchSession()` and `newSession({ parentSession })` report cancellation before replacement.
- [ ] `newSession()` leaves out the parent's conversation, name, and `usage` entries.

Naming stays independent of idle checks and session-operation locking.

### Startup hook

[Startup hook](../src/startup.ts):

- [ ] Pi and extension imports share the `SessionManager` prototype.
- [ ] CLI flag values aren't available while extension factories run.
- [ ] Pi calls `buildSessionContext()` on the startup session after it fills in CLI flags, and before JSON headers, extension binding, or prompts. Earlier calls from extension factories on scratch managers come before flag values exist, and the hook ignores them.
- [ ] `getHeader()` returns the live, writable header before a new session file is written.
- [ ] Pi turns failures while building the startup context into nonzero exits.
- [ ] Reload and replacement don't apply the CLI flag again.

The one-shot hook is restored before forwarding or throwing.

### Parent lookup

[Parent lookup](../src/parent.ts):

- [ ] Default session groups are still under `getAgentDir()/sessions/`.
- [ ] Headers identify exact IDs and the session cwd.
- [ ] Lookup never triggers migration or modifies parents.

### Generation

[Generation](../src/auto-title/generate.ts):

- [ ] Pi normalises title requests and applies provider authentication.
- [ ] The title request contains one user message.
- [ ] Unsupported thinking levels are rejected before a request.
- [ ] Only complete, non-empty text responses become titles.
- [ ] Provider errors don't expose raw error details.
- [ ] Requests keep the 15-second deadline, `cacheRetention: "none"`, and `maxRetries: 0`.
- [ ] Pi applies the title model's `samplingParamsByThinkingLevel` using its effective physical level, including `off`.
- [ ] An unavailable configured model is rejected before a request, with no fallback to the active model.
- [ ] The [shared thinking levels](../../../utils/src/thinking-levels.ts) list every level that the `thinkingLevel` setting accepts, including `off`, and matches the levels in the [README](../README.md#configuration).
- [ ] A virtual model's unknown output limit never becomes a zero-token request.
- [ ] Registry dispatch caps the extension's 1,024-token title budget to the routed physical model, and a smaller known model limit is kept. Codex sends the cap as `max_output_tokens` (`openai-codex-responses.js` in pi-ai).
- [ ] For OpenCode models, registry dispatch sends the request's `sessionId`, a new UUIDv7 for each title request, in the `x-opencode-session` header (`getOpenCodeSessionHeaders` in `model-runtime.js`). No conversation data is in this header.

The extension leaves sampling selection to the registry. It keeps its own token budget, disabled cache retention, and no-retry policy.

In Pi 1.6.1 to 1.8.0, Codex sends the initial GPT-6 thinking effort in the request's top-level `reasoning.effort`. This applies to title requests.

### Naming

The [naming lifecycle](../src/auto-title/runtime.ts) and the [naming adapter](../src/auto-title/index.ts) own this behaviour.

The [naming guide](naming.md#cancellation-and-retries) states what users see.

- [ ] Pi's session events let naming make one automatic attempt per load.
- [ ] Branch changes, session changes, and reloads cancel a generation in progress.
- [ ] Every agent run that emits a user `message_start` ends with `agent_settled`.
- [ ] Pi saves a user message, after `message_end` handlers finalise or replace it, before it emits the `context` event for the next model request. Automatic naming starts at that `context` event.
- [ ] `agent_settled` still reports `aborted` for an abort after the low-level agent loop ends, for example during `agent_before_settle`, when `ctx.signal` no longer fires.
- [ ] A name that the user or another extension sets during generation is visible through `getSessionName()`, so the generated title is discarded.
- [ ] Results of a superseded or cancelled generation are discarded.
- [ ] `pi.appendUsage()` appends a `usage` entry with the record's `kind`, `provider`, `model`, and `usage` (`appendUsage` in `core/session-manager.js`).
- [ ] `getSessionStats()` in `core/agent-session.js` counts `usage` entries.
- [ ] The footer (`modes/interactive/components/footer.js`) includes the cost of `usage` entries.
- [ ] The `/session` breakdown groups `usage` entries by their `provider` and `model` (`getUsageCostBreakdown` in `core/usage-totals.js`).
- [ ] A `usage` entry projects to no model messages (`sessionEntryToContextMessages` in `session-manager.js`), and model requests are built from that projection, so a title response recorded during a run, even between a tool call and its result, stays out of the model context.
- [ ] Quit and session replacement (`dispose` and `teardownCurrent` in `core/agent-session-runtime.js`) and reload (`reload` in `core/agent-session.js`) emit `session_shutdown` before they invalidate the extension binding.
- [ ] `pi.appendUsage()` throws for an invalidated binding (`assertActive` in `core/extensions/loader.js`).
- [ ] Naming events and metadata-only name updates work in TUI, print, JSON, and RPC modes, with no conversation messages or custom stdout.
- [ ] Persistence and child creation replace sessions without leaking old naming callbacks.
- [ ] `buildSessionProjection().messages` applies the latest `context_edit` for each target, so naming sends the saved session projection.
- [ ] `switchSession()` awaits `session_before_switch` handlers before it opens the target file, so text and names that change during that wait stay in the replaced session.

Naming holds a generated automatic title until its run settles, because Pi reports a late abort only in `agent_settled`. If a run never settles, its automatic title is never saved.

## Limitations

These limits come from Pi behaviour.

### Startup parent

In Pi 1.4.0 to 1.8.0, the built-in CLI has no option to set a parent for a new or ephemeral session without copying history. The `--parent-session` extension flag uses a scoped prototype hook to set the parent in the live header.

| Private hook                                                                                                 | Features that depend on it                               | Parity | Public API Pi would need                                                                               |
| ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------ |
| `SessionManager.prototype.buildSessionContext`, replaced once at startup ([startup hook](../src/startup.ts)) | `--parent-session` on a new or ephemeral startup session | None   | Startup session options or a header field, such as `parentSession`, set before the first context build |

In Pi 1.8.0, `buildSessionContext()` and its startup call in `createRuntime` (`main.js:743`) are unchanged from Pi 1.7.0, and Pi still has no public replacement: no `--parent-session` CLI option and no startup header option. After startup, an extension command can call `ctx.newSession({ parentSession })`. SDK callers can supply a session manager created with `parentSession`.

### Option order

In Pi 1.4.0 to 1.8.0, Pi resolves its built-in session-selection options before extensions load. [Parent lookup](sessions.md#parent-lookup-from-the-cli) states what users see when an option conflicts with `--parent-session`.

### Custom directories

In Pi 1.4.0 to 1.8.0, in-memory session managers don't remember a custom directory. [Session directories](sessions.md#session-directories) states the directories that `/sesh persist` and parent ID lookup use as a result.

### Path comparison

Pi 1.5.2 to 1.8.0 compare session directories and session cwds case-insensitively on Windows (`pathsEqual` in `session-manager.js`). Parent ID lookup still collects the default groups and the custom directory as plain strings. On Windows, a custom directory that names a default group with different letter case can list the same file twice and report an ambiguous ID. This was not checked on Windows.

### Model references

Pi 1.5.2 to 1.8.0 accept `--model` provider IDs that contain `/`, such as URL-derived llama.cpp IDs, by matching known provider IDs. The `titleModel` `model` setting still splits at its first `/`, so such a provider can't be the title model.

### Missing working directory

In Pi 1.5.2 to 1.8.0, interactive `ctx.switchSession()` asks how to open a session whose stored working directory no longer exists: continue, fork, or cancel. `/sesh persist` saves the snapshot with the current working directory, so Pi asks only if that directory was removed during the session. Cancel removes the saved file, as before. Fork switches to a copy with a new session ID and keeps the saved file, and the confirmation still names the saved file.

### Cancellation

Authentication and providers can ignore cancellation of a [title request](../src/auto-title/generate.ts).

### Late title usage

The shutdown callback disposes the title runtime; see [Cost](naming.md#cost) for what the user sees.

If the provider returns a response despite cancellation, the title runtime suppresses a recording error from that cancelled generation.
