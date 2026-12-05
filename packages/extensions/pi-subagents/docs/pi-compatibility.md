# Pi compatibility for maintainers

[pi-subagents](../README.md) · [Glossary](../GLOSSARY.md)

> Last verified against Pi 1.8.0 with offline suites on Linux and a source review of the Pi 1.7.0 to 1.8.0 changes. The last terminal run was a tmux run on Linux with the offline fixture on Pi 1.7.0, which covered terminal card expansion, opening the task panel with `/subagents` and Ctrl+Alt+S, a foreground task, a `launch_args` child that starts in RPC mode, and a terminal background wait. Not covered: the [ADR 0003 runtime probe](adr/0003-keep-task-history-in-child-sessions.md#runtime-checks), which last ran on Pi 1.0.2; the offline probe of resumed tool loadouts, which last ran on Pi 1.3.0; the SDK idle-wake probe; terminal resizing and task-view opening; terminal abort cards; templates, nested task trees, and Ctrl+B and Ctrl+D in a terminal; key-release handling, header space, and live titles; overlay closure while another extension's overlay is open; viewer rows of child tool calls with malformed arguments; physical mouse and image protocols; macOS; Windows; simultaneous [writer-lease](../GLOSSARY.md#history) acquisition; actual disk exhaustion; a viewer row of a `!` command whose full output could not be saved; a child's idle cache warming; live providers.

## Upgrade procedure

Run the [manual checks](validation.md).

## Checklist

The child-process backend depends on Pi's public lifecycle and RPC ordering, while [task](../GLOSSARY.md#tasks-and-processes) ownership and [capacity](../GLOSSARY.md#tasks-and-processes) belong to this package.

### Launch and stop

- [ ] The official subagent example's invocation selection still handles script, compiled-binary, and PATH launches.
- [ ] `--approve` trusts project-local files for the run, and `--no-approve` ignores them.
- [ ] When `--mode`, `--approve`, or `--no-approve` appears again later in the arguments, the later flag applies, so the extension's flags apply over the same flags in [launch arguments](tasks.md#launch-arguments).
- [ ] After `--`, Pi reads an argument that starts with `@` as a file input and every other argument as a message. The [launch-argument check](tasks.md#launch-arguments) rejects `--`, so that the extension's trust flag applies.
- [ ] Pi still resolves a relative value of `--extension`, `-e`, `--skill`, `--prompt-template`, `--theme`, and `--agent-dir` from the working directory, and converts a `file://` value to an absolute path. Its package manager still reads values with the prefixes in `REMOTE_SOURCE` in [tool-schema.ts](../src/tasks/tool-schema.ts) as built-in, npm, or git sources when it accepts them as package sources: compare them with `resolveExtensionSources` and `parseSource`.
- [ ] On Windows, the drive-path conversion of `settingsPath` in [config.ts](../src/config.ts), through `windowsDrivePath` of the utils [paths](../../../utils/src/paths.ts), mirrors Pi's private `normalizeWindowsShellPath` in `dist/utils/paths.js`, which Pi's `resolvePath` applies before it expands `~` and resolves the path. Recheck both on each Pi update.
- [ ] Pi still reads the value of `--system-prompt` and `--append-system-prompt` from a file of that name relative to the working directory when one exists, so [templates](tasks.md#templates) reject these flags.
- [ ] Pi opens a `--session` file in the working directory of its header, so the [resume check](history.md#resume) compares that directory with the supervisor's.
- [ ] Before it parses the other arguments, Pi still takes out each `--agent-dir` and the argument after it, whatever it is, also `--`; it stops at a `--` that it reaches as a delimiter, fails on a missing or empty value, keeps the last value, and leaves `--agent-dir=value` to the parser (`takeAgentDirArg` in Pi's `dist/cli/agent-dir-arg.js`). `takeAgentDirs` in [tool-schema.ts](../src/tasks/tool-schema.ts) models this pass for the launch-argument check, template path resolution, and the template conflict check.
- [ ] `VALUE_FLAGS` in [tool-schema.ts](../src/tasks/tool-schema.ts) still lists each Pi flag that always takes the next remaining argument, whatever it is (`args[++i]` in Pi's `dist/cli/args.js`), apart from the flags that other parameters own. No other flag, including an unknown flag, takes a next `--mode`.
- [ ] An unmatched `--model provider/id` value with an unrecognised provider prefix fails the launch. The whole value can instead match a catalogue ID under another provider.
- [ ] An unlisted model ID under a known provider can reach that provider.
- [ ] `get_state` returns the resolved model and the thinking level clamped to it.
- [ ] Provider-stream assistant `message_end` events carry the physical `provider`, `model`, and Pi `thinkingLevel`. Synthetic failure events name the selected model and can omit `thinkingLevel`.
- [ ] Failed virtual-model routing gives an assistant `message_end` that names the virtual model with `stopReason: "error"`.
- [ ] `thinking_level_changed` reports later changes of the thinking level.
- [ ] `new_session` accepts `parentSession`.
- [ ] `set_session_name` names the new session with the task description.
- [ ] A new session writes no file until Pi persists the first prompt.
- [ ] Without a `--tools` list that replaces the defaults, and without `--no-tools` or `--no-builtin-tools`, Pi restores a resumed session's tool loadout from its session file instead of the `defaultTools` setting.
- [ ] Without a `--tools` list that replaces the defaults, and without `--no-tools` or `--no-builtin-tools`, a resumed child also turns on registered `direct` and `model-only` tools that no system message of the child file adds or removes, unless `defaultActive: false`.
- [ ] A `--tools` list of `+`/`-` modifiers restores the recorded loadout and then applies the modifiers.
- [ ] `clear_queue` clears pending steering and follow-up input before `abort`. Prompts deferred during `agent_settled` remain scheduled after its handlers finish.
- [ ] Closing stdin disposes the collectors and RPC event stream, then awaits `session_shutdown`.
- [ ] Pi awaits `session_shutdown` for session replacement, reload, and graceful exit.
- [ ] On stdin EOF and graceful exit, Pi aborts the active run and waits until it settles before `session_shutdown`.
- [ ] Pi's SIGTERM handler stops its tracked detached commands.
- [ ] RPC mode does not exit on the first SIGTERM that arrives while it shuts down.
- [ ] After `session_shutdown`, Pi loads new extension instances for the replacement or reloaded session.
- [ ] Pi sets up extension shortcuts after `resources_discover`, where lifecycle claims register.
- [ ] Process depth and logical task identity survive extension reload and session replacement.
- [ ] The environment variables for process depth and logical task identity do not reach shell tools.

Resume opens the task's [child file](../GLOSSARY.md#history) with `--session` and checks its session ID before `begin`.

The [depth tests](../validation/descendants.test.ts) cover the active and the hidden case.

Pi reloads extension modules inside one Node process, and the depth environment variable is already removed after the first load, so the process depth and the active run are kept on `process` instead of in module variables.

The supervisor takes the final text from the child's assistant events and reads the statistics before stdin EOF. Because Pi loads new extension instances after `session_shutdown`, a revoked [session binding](../GLOSSARY.md#tasks-and-processes) is never opened again. Because shortcuts are set up after `resources_discover`, the panel shortcut that the startup handler claims works at once.

Normal completion and graceful exit retain depth-aware escalation. Cooperative EOF remains necessary after supervisor SIGKILL. After stdin EOF during a run, a child writes the abort's entries to its [child file](../GLOSSARY.md#history) before its shutdown handlers run, so the file can change once after supervisor SIGKILL.

Pi's abort before `session_shutdown` sets how a foreground task stops when its supervisor exits during a run; see [immediate stop](shutdown.md#immediate-stop). Pi's SIGTERM handling during shutdown sets how a child that blocks its shutdown ends; see [process-group cleanup](shutdown.md#process-group-cleanup).

### RPC and results

- [ ] Exported RPC unions match LF-delimited records, optional CR stripping, command IDs, and `extension_ui_response` routing.
- [ ] Pi exports no wire schema, so recheck the schemas in [rpc-records.ts](../src/child/rpc-records.ts) and [entry-schema.ts](../src/history/entry-schema.ts) against Pi's RPC records and session entries: each field that the extension reads, and whether Pi's declarations let it be absent.
- [ ] pi-ai's `StopReason` still declares the values in `STOP_REASONS` in [run.ts](../src/child/run.ts).
- [ ] A handled command completes without `agent_settled` only when no run has been observed on the connection.
- [ ] Pi defers input that arrives during `agent_settled` until its handlers finish.
- [ ] `get_session_stats` returns cumulative tokens and total cost for every entry in the session file, including earlier runs and abandoned branches.
- [ ] Tool-result `details` stays outside model context.
- [ ] `pi.appendUsage(record)` entries count in `getSessionStats()`, the footer, and the cost breakdown.
- [ ] `pi.appendUsage` entries stay out of model context.
- [ ] Chat hides `pi.appendUsage` entries for kinds other than `cache_warm`.
- [ ] `pi.appendUsage` is available while Pi awaits `session_shutdown` handlers.
- [ ] `pi.appendUsage` emits `entry_appended` after a successful append.
- [ ] RPC mode forwards session events, including `entry_appended`, while subscribed.
- [ ] Session listeners receive the final `message_end` after extension middleware.
- [ ] `pi.getCommands()` reports the `subagents` command with its extension's `sourceInfo.path`.
- [ ] A file-based extension has an absolute `sourceInfo.path`, and a synthetic source, such as an inline extension, names no file.
- [ ] With the same path in settings and `-e`, Pi loads the extension once.
- [ ] When `-e` and settings load different copies of the package, Pi stops at startup.
- [ ] `ctx.ui.setStatus` sends its RPC request before the command's `handled` response.
- [ ] A command that throws still returns `handled`, with an `extension_error` record.
- [ ] Tree navigation to a user or custom message moves the leaf to its parent, also when that entry is the current leaf.
- [ ] Tree navigation to any other entry selects that entry.
- [ ] Navigation without a summary appends no entry and emits no `session_start`.
- [ ] Cancelling `session_before_fork` cancels RPC `fork`.
- [ ] Cancelling `session_before_switch` cancels RPC `new_session`.
- [ ] Before-tree, before-fork, and before-switch hooks run before teardown.
- [ ] After a cancelled change, a cancelled or failed branch summary, or a fork or switch that fails before teardown, Pi emits no session event.
- [ ] `session_tree` and replacement `session_start` supply the final [selected ancestry](../GLOSSARY.md#history), including user-entry parent selection.
- [ ] Pi writes an agent-loop message synchronously after it emits `message_end`.
- [ ] Pi writes a custom message that it appends outside a model turn through `_appendCustomMessage` (`dist/core/agent-session.js`) before it emits that message's `message_start` and `message_end`.
- [ ] Pi writes a custom entry, usage entry, or context edit before it emits `entry_appended`, when the file already exists.
- [ ] Pi creates the file with the first user or assistant message.

Type-checking fails when `PromptDisposition` and `promptDispositions` in [rpc-records.ts](../src/child/rpc-records.ts) differ, and a `prompt` response with another disposition fails the child's connection with `Invalid Pi RPC record`. A stop reason outside `STOP_REASONS` fails the run.

The reader's 30 ms refresh delay ([reader.ts](../src/history/reader.ts) `refresh`) coalesces notifications and gives a message write time to finish. An early read can still see a partial first flush.

Pi 1.6.1 to 1.8.0 include the corrected cache-read and cache-write breakdown of classifier calls in child totals when codemode reports their usage.

Ordinary prompts fail during compaction or a branch summary. The cancelled session changes above append no entries.

A handled command can start model work. Work that the connection observed must settle before result collection. A pending prompt prevents collection from closing stdin, and input after closing resumes the task in its child file. A baseline `get_session_stats` read after `begin` gives each run's usage.

Background results use the `custom` role, so they do not keep the child's earlier reply in its result. Live task totals add the child's `usage` entries from `entry_appended`, including `cache_warm` entries.

The extension adds `--extension` with its own source path only when that path is absolute; otherwise, the child's settings must load the package. [Launch arguments](tasks.md#launch-arguments) can add other `-e` flags. See [what a child inherits](children.md#what-a-child-inherits) for the user-visible result.

The before-change hooks invalidate old bindings before teardown. When Pi emits no session event after a change, the [session binding](../GLOSSARY.md#tasks-and-processes) reopens its task registry at the next interaction. Tasks stopped by the change remain cancelled.

### Extension UI and registration

- [ ] Registration in the extension factory activates a `model-only` tool before `session_start` handlers run.
- [ ] Without a `--tools` list that replaces the defaults, and without `--no-tools` or `--no-builtin-tools`, registering a tool again with an unchanged exposure replaces its definition and does not activate it again.
- [ ] With a `--tools` list that replaces the defaults (no `+`/`-` modifiers), any registration activates every registered declarable tool that the list names.
- [ ] Hidden registration prevents model and codemode calls from launching disabled tools.
- [ ] Tool renderers receive partial arguments, shared state, expansion state, and streaming results.
- [ ] The tool render context supplies `keyHint`, which formats Pi's configured keybindings, also for `ToolExecutionComponent` rows that the viewer creates.
- [ ] Pi's default shell draws the box around both renderer slots, with pending, success, and error backgrounds.
- [ ] A renderer's mouse region handles clicks before Pi's expansion toggle.
- [ ] On reload, Pi rebuilds the chat before `session_start`, and the tools registered at load supply the cards of replayed calls.
- [ ] RPC `select`, `confirm`, `input`, and `editor` requests and replies still map to `ctx.ui`.
- [ ] Supported dialog timeouts pass through RPC.
- [ ] `ctx.ui.editor` still takes no abort signal, and the interactive editor still expands tabs, normalises line ends, and trims the text that it returns.
- [ ] `@earendil-works/pi-tui` still exports `Container`, `Spacer`, `Text`, `Loader`, `ScrollView`, `MouseRegion`, `truncateToWidth`, `visibleWidth`, and `isKeyRelease`, which the cards, panel, viewers, and widget import.
- [ ] `truncateToWidth` and `visibleWidth` clip and measure styled text in terminal columns.
- [ ] The theme still defines the `dim`, `muted`, `accent`, `error`, `warning`, `border`, `toolTitle`, `toolOutput`, `mdCode`, `customMessageLabel`, `scrollbarThumb`, `scrollbarTrack`, `success`, and `bashMode` colours.

These `--tools` contracts set the [registration rule](../AGENTS.md#boundaries). Without a `--tools` list that replaces the defaults, Pi activates a tool again only when its exposure changes to `model-only`, so active tools that another extension chose at `session_start` stay. With such a list, Pi activates every listed tool again on any registration, so a registration after the factory's restores the active tools from before it and keeps only the owned tools whose exposure turned on.

Fire-and-forget child UI is dropped. Because `ctx.ui.editor` takes no signal, a forwarded editor stays open after its run is cancelled, and `editorText` in the [dialog forwarder](../src/child/dialogs.ts) copies the editor's whitespace changes to detect an unchanged prefill; when Pi adds an editor signal, pass it and close the editor on cancellation.

The libs [prompt-parts](../../../libs/src/prompt-parts/README.md) coordinator owns the `before_agent_start` append checks.

### Background jobs

[Jobs](../GLOSSARY.md#tasks-and-processes) use Pi's public bash tool definition with owned process operations, without overriding `bash`.

[ADR 0005](adr/0005-background-jobs.md) defines the tool and delivery contracts; [ADR 0007](adr/0007-own-job-processes-and-bound-logs.md) defines process ownership and bounded logs.

- [ ] `createBashToolDefinition` and `getShellConfig` do not read the user's settings.
- [ ] The tool's `execute` reads `command` and `timeout` and ignores its tool-call ID.
- [ ] The tool's `execute` passes `exec` the prefixed command, working directory, abort signal, timeout in seconds, and the session and model environment from the supplied tool context.
- [ ] The tool resolves `structuredContent.exit_code` from the exit code that the operations return, including non-zero codes.
- [ ] When an operation throws `aborted` or `timeout:<seconds>`, Pi's bash tool supplies the corresponding status text in its error.
- [ ] `getShellConfig(shellPath)` returns `shell`, `args`, and optional `commandTransport`: `"argv"` or omitted appends the command to `args`, `"stdin"` writes it to stdin, and `"env"` sets it in the environment variable that `SHELL_COMMAND_ENV_VAR` names.
- [ ] `pi.getSettings()` returns the raw `shellPath` and `shellCommandPrefix` settings.
- [ ] Pi's settings manager expands `~` and `file://` in `shellPath`.
- [ ] On Windows, Pi's settings manager converts Git Bash, MSYS, Cygwin, and WSL drive paths in `shellPath`.
- [ ] Pi passes `shellCommandPrefix` unchanged.
- [ ] Pi's tracked-children cleanup does not cover the owned job operations.
- [ ] The bash tool creates its full-output log only from output that its operations pass to its `onData`, so the owned job operations, which do not pass output to it, create no second log.
- [ ] `DEFAULT_MAX_LINES`, `DEFAULT_MAX_BYTES`, and `truncateTail` keep the 2,000-line and 50 KiB tail limits of job results and log reads.

The job wrapper must supply the command prefix and resolved shell path explicitly. The extension sets the outcomes in [job results](jobs.md#job-results).

With stdin transport, the runner adds an error handler to the shell's stdin before it writes the command, because a shell can close stdin before it reads the command, and an unhandled stream error would crash the supervisor.

`shellOptions` in [jobs](../src/jobs/registry.ts) uses Pi's in-memory settings manager to normalise `shellPath`.

On Windows, when Pi does not find Git Bash in its known locations, Pi 1.6.1 to 1.8.0 check the Git installation on `PATH` before they try a generic `bash.exe`. Jobs use that search order when no shell path is set.

The registry's synchronous Node `exit` hook covers Pi exits that skip `session_shutdown`, and stays active until group cleanup ends. No private Pi tracker API is imported. Job output stays in the owned bounded writer and result tail.

In Pi 1.6.1 to 1.8.0, tail truncation can keep the end of an overlong line followed only by blank lines. The byte and line limits stay the same.

### Background and viewer contracts

The offline tests exercise background waits in `agent_end`, slash commands during `agent_end` waits, abort and stdin-EOF cleanup, print and JSON settling, and prepared idle RPC context. The [SDK race cases](../validation/abort-races.test.ts) cover background results at abort boundaries, aborts after process exit, aborts during a timed-out job's stop, and descendant cancellation acknowledgements. Recheck these contracts on upgrade:

- [ ] Pi sends the RPC `agent_end` event only after the `agent_end` handlers finish.
- [ ] The TUI working loader stays visible until `agent_end` handlers finish.
- [ ] Working-message changes apply while `agent_end` handlers run.
- [ ] RPC `abort` and **Esc** in the TUI abort `ctx.signal` during `agent_end`, and Pi then settles without `agent_before_settle`.
- [ ] Returning `continue: true` from `agent_before_settle` keeps the prepared system prompt without running `before_agent_start` again.
- [ ] Pi flushes messages that `sendMessage` with `triggerTurn: false` sends in `agent_before_settle` also when it settles after an abort.
- [ ] Pi saves `sendMessage` with `triggerTurn: false` in `turn_end`, with custom message events, after the `turn_end` handlers finish, also when an abort follows.
- [ ] Tool calls or queued input that already need a request satisfy `continue: true` from `turn_end`, so it adds no second request.
- [ ] `ctx.hasPendingMessages()` counts follow-up and steering input sent through `prompt`, but not messages from `sendMessage()`.
- [ ] Slash commands sent through `prompt` execute while a supervisor waits in `agent_end` or `agent_before_settle`.
- [ ] Terminal execution events precede `agent_end`.
- [ ] `agent_end` can arrive before settle handlers finish.
- [ ] RPC `abort` can wait for settle handlers.
- [ ] In all modes, an idle `sendMessage` with `triggerTurn` runs `before_agent_start` with `messageType: "custom"`.
- [ ] In all modes, an idle `sendMessage` with `triggerTurn` adds pending `nextTurn` messages after its starting message, in one run.
- [ ] The session is busy when an idle `sendMessage` with `triggerTurn` returns.
- [ ] When an `agent_settled` handler calls `sendMessage` with `triggerTurn`, Pi starts the run after the handlers finish.
- [ ] Pi runs no tool call of an assistant response with `stopReason: "error"` or `"aborted"`.
- [ ] JSON `message_start`, `message_update`, and `message_end` events, with `assistantMessageEvent` content indices and tool-call deltas that `ToolCallArgumentsStream` reads, rebuild a streaming assistant message.
- [ ] Execution events carry the `toolCallId` of a call in that streaming message.
- [ ] `ToolExecutionComponent` applies streamed `updateArgs`, `updateResult`, and `setExpanded`.
- [ ] Without `setArgsComplete`, the built-in tool renderers read no files, as in Pi's own history.
- [ ] Inline custom UI receives the panel's input and restores the editor when it closes.
- [ ] A full-terminal custom overlay closes only its own overlay.
- [ ] Widget `MouseRegion`s receive fullscreen left clicks.

The supervisor's `agent_end` handler waits only after `stop` or `toolUse`. In print and JSON modes and in nested supervisors, `agent_before_settle` can also wait after a final error, which Pi runs after retry and compaction. Neither wait blocks retry or compaction. Low-level follow-up queues can remain unconsumed after an abort. [Delivery](../src/delivery.ts) uses the `turn_end` save for `resultDelivery: "turn_end"` ([ADR 0006](adr/0006-deliver-background-results-at-turn-end.md)).

A child waits in `agent_end` after a normal reply, and in `agent_before_settle` after a final error that Pi does not recover. Read the final statistics and close stdin after `agent_end` without waiting for the abort reply. A shared deadline still bounds abort, the statistics read, and shutdown. The idle wake in delivery depends on the idle `sendMessage` contracts.

The child-file reader parses complete nonblank JSON lines strictly in memory. It rejects invalid UTF-8, malformed JSON, invalid headers or entries, duplicate entry IDs, and a non-null parent ID that does not name an earlier entry. It ignores bytes after the last LF before decoding, including a partial final UTF-8 character, and never modifies the file. An entry is invalid when a field that the extension reads, directly or through Pi's session projection, has the wrong type; the reader keeps unknown fields and entry types, and retains each entry unchanged. The supervisor checks the fields that it consumes from each RPC record, and a record that is not strict UTF-8, malformed, or oversized fails the child's connection with `Invalid Pi RPC record`. The supervisor never requests a child's entries over RPC; see the [file-only history update](adr/0003-keep-task-history-in-child-sessions.md#file-only-history-update). Do not substitute Pi's permissive `parseSessionEntries` helper or `SessionManager.open`; see [limitations](#limitations).

The resume warning ignores the calls of a failed or aborted response, and the viewer shows the response's error for them. Through the session projections, `show --last` returns the active conversation's text and cursor. The child file's ancestry of the selected run supplies digest paging, cursors, and cumulative usage; raw append-order entries from abandoned branches are excluded. The [last-text test](../validation/show.test.ts) confirms that Pi adds the empty aborted message after an abort during a tool call, and that an abort while the model is thinking saves the thinking block, because without these messages the skips have no coverage.

The panel uses inline custom UI, and a viewer in fullscreen mode a full-terminal overlay, through the libs [responsive custom UI](../../../libs/src/tui/responsive-custom-ui/README.md). Host remounts preserve the logical task panel and transcript.

The [input cases](../validation/input.test.ts) exercise running input, deferred settle-boundary input, input during exit and resume, and owner-only resume of inactive descendants. The [digest cases](../validation/show.test.ts) exercise ancestry-scoped paging.

## Limitations

- In Pi 1.0.2, 1.2.0, 1.3.0, 1.4.0, and 1.5.0, Pi added an empty assistant message with `stopReason: "error"` after an abort during a tool call. In Pi 1.5.1 to 1.8.0, the message has `stopReason: "aborted"`.
- In Pi 1.2.0, a source comparison with Pi 1.0.2 found the session manager, RPC mode, session runtime, extension loader, tree navigation, extension-command handling, `entry_appended` emission, and session statistics unchanged. `agent_settled` gained an `aborted` field.
- In Pi 1.3.0, a source comparison with Pi 1.2.0 found the session manager, RPC mode, print mode, extension runner, extension types, and agent core unchanged. `AgentSession` changed only in restoring a resumed session's tool loadout from its transcript.
- In Pi 1.3.0, Pi's session loader appends a newline to a file that ends with a partial line.
- In Pi 1.4.0, a source comparison with Pi 1.3.0 found the session manager, RPC mode, print mode, extension runner, and extension types unchanged. `AgentSession` changed in transcript tool restoration, recovery omission, and the compaction check; agent core added request `identity`.
- In Pi 1.4.0, a source review found that resume also turns on registered `direct` and `model-only` tools that the child file never recorded, unless `defaultActive: false`. The `session_start` registration hides them again where needed.
- In Pi 1.5.0, a source comparison with Pi 1.4.0 found RPC mode, print mode, the extension runner, the bash tool, truncation, and the agent loop unchanged. The session manager now removes an entry from memory when its write fails, and forks write through one file handle. `AgentSession` keeps the order of tools that stay active and appends newly activated ones; hidden tools still drop out of the loadout.
- In Pi 1.5.0 to 1.8.0, `ToolExecutionComponent.updateArgs` applies new arguments at the next render instead of at once.
- In Pi 1.5.1, a source comparison with Pi 1.5.0 found the session manager, the agent loop, and transcript tool restoration unchanged. The extension runner changed only for Markdown transformers, the bash tool only in the timeout status of Pi's local shell operations, which jobs replace, and truncation outside `truncateTail` and the default limits. The session runtime, RPC mode, and print mode changed in shutdown; the [launch and stop](#launch-and-stop) checklist names the abort and SIGTERM contracts. `AgentSession.reload()` now rejects a call during a run or a compaction.
- In Pi 1.5.2, a source comparison with Pi 1.5.1 found the session manager, `AgentSession`, RPC mode, print mode, the extension runner, the bash tool, and agent core unchanged. Startup, interactive mode, and the session runtime changed only in opening a session whose stored working directory is missing: interactive mode now also offers to fork it. Children run in RPC mode, which still exits with an error.
- In Pi 1.6.0, a source comparison with Pi 1.5.2 found the session manager changed only in session listing. RPC mode now subscribes to the session before `bindExtensions`, so the supervisor also receives events that `session_start` handlers emit, such as `entry_appended`, and `new_session`, `switch_session`, `fork`, and `clone` run `session_start` once for the new session instead of twice. The extension appends entries only when a run or job starts or ends, never while the session binding opens, so these earlier events cannot satisfy a wait for a run or job entry. RPC mode writes session-replacement diagnostics to stderr, which reaches a failed task's text only through the stderr excerpt.
- In Pi 1.6.0, the agent loop began recording an "Operation aborted" error result for each tool call that an abort skips in a batch. Pi 1.6.1 to 1.8.0 keep this behaviour. [Resume](history.md#resume) states when the interrupted-cycle warning still appears.
- In Pi 1.5.1 to 1.8.0, a source review found that the `cacheWarming` setting defaults to `idle`, also in a child. Pi then keeps the child's cache-warming timer after the run settles, and cancels it when it disposes the session, after `session_shutdown`. A warming request that completes between the supervisor's read of the child's statistics and that disposal adds a usage entry to the [child file](../GLOSSARY.md#history), outside the run's reported usage, so supervisor totals miss it ([usage accounting](background-results.md#usage-accounting)). In Pi 1.7.0, the GitHub Copilot Claude models declare a prompt cache for the first time, so a child on one of them can also send these warming requests.
- In Pi 1.6.1, the session-file and RPC input readers scan only newly decoded text for line breaks. The session manager also collects post-compaction context entries one at a time, so a long branch does not exceed the argument limit. RPC mode now handles `SIGHUP` on Windows and stops tracked shell process trees after disposal on every shutdown path, including stdin EOF. On Windows, Pi waits up to 2 seconds for `taskkill` before it exits. The supervisor still owns task and job process cleanup.
- In Pi 1.6.1, a user `!` command whose truncated output could not be saved records `fullOutputError` instead of `fullOutputPath`. The task viewer passes both to Pi's row, which then states why the output was not saved.
- In Pi 1.7.0, a source comparison with Pi 1.6.1 found the session manager, `AgentSession`, the session runtime, RPC mode, print mode, the extension API, the bash tool, truncation, shell lookup, and agent core unchanged; session totals only add the optional `imageOutput` count. Pi removes the OSC 7577 resume token from the environment at startup, so children do not receive it. Pi's startup now writes an invalid `models.json` warning to stderr in every non-interactive mode, including RPC, which reaches a failed task's text only through the stderr excerpt.
- In Pi 1.8.0, a source comparison with Pi 1.7.0 found agent core, RPC mode, print mode, the CLI argument parser, the settings manager, the package manager, path normalisation, truncation, and `ToolExecutionComponent` unchanged. The changes that reach the extension are these:
  - Opening or creating a session no longer creates its session directory; Pi creates it when it writes the first session file. A new child's directory can therefore be missing when the supervisor takes the [writer lease](../GLOSSARY.md#history), for example when the supervisor's own session lies elsewhere through `--session <path>` or `--no-session`. The ADR 0003 [run lifecycle](adr/0003-keep-task-history-in-child-sessions.md#run-lifecycle) gives the order for a new task.
  - `SessionManager.open` without `sessionDir` now creates new sessions in the default directory of the session's working directory instead of the opened file's folder, and `getCustomSessionDir()` returns the custom session directory or `undefined`. The extension calls neither in shipped code, and a running child cannot start a new session, fork, or clone.
  - Selecting a user or custom message that is the current leaf in `/tree` now moves the leaf to its parent instead of doing nothing. `session_before_tree` then fires, and the supervisor stops running tasks as for any other navigation that moves the leaf.
  - `getShellConfig()` returns `commandTransport: "env"` for Git Bash and other `bash.exe` on Windows, except WSL launchers, and the job runner passes the command in `SHELL_COMMAND_ENV_VAR`. This is not verified on Windows.
  - If another prompt starts streaming while `prompt()` prepares input, Pi queues the prepared input by its `streamingBehavior` or rejects it if none was supplied. The supervisor sets `streamingBehavior` on each prompt and input that it sends to a child, apart from `/subagents` commands, which Pi runs before it queues or starts anything.
  - On terminal loss, Pi's exit deadline can expire before `session_shutdown` runs ([libs limitation](../../../libs/docs/pi-compatibility.md#limitations)); the [supervisor hard exit](shutdown.md#supervisor-hard-exit) then applies. This is not verified in a terminal.
  - `pi.appendUsage()` is new; the extension writes [run usage](../GLOSSARY.md#results) with it ([ADR 0013](adr/0013-count-run-usage-at-run-end.md)).
- In Pi 1.6.1 to 1.8.0, the extension leaves a template's `-e` or `--extension` value unchanged by its prefix: `builtin:`, `npm:`, `git:`, `http://`, `https://`, or `ssh://`. Pi's package manager reads a value with one of these prefixes that it does not accept as a package source, such as `git:foo`, `https://localhost`, or `https://example.org/o/@v1/index.js`, as a local path in the child's working directory. Such a value in a global template therefore makes the child read an extension from the project directory. Pi's source parser, `DefaultPackageManager.parseSource`, is private, so the extension cannot classify sources exactly; see [replacement opportunities](#replacement-opportunities).

## Replacement opportunities

Pi 1.8.0 exports no classifier for extension sources. An exported function that classifies a source as built-in, npm, git, or local, as `-e` reads it, would replace the `REMOTE_SOURCE` prefix check in [tool-schema.ts](../src/tasks/tool-schema.ts) and remove the [limitation](#limitations) on prefixed sources.
