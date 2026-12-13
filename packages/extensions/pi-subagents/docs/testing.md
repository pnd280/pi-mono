# pi-subagents test coverage for maintainers

[pi-subagents](../README.md)

The e2e suites in [validation](../validation) run offline Pi supervisors and RPC children in disposable workspaces, with a scripted model.

## Must not regress

Launch and trust:

- **Critical, e2e:** Untrusted project settings cannot change launch configuration, templates, or the `subagent` description, or turn on `jobs`.
- **Critical, e2e:** Children receive the supervisor's project-trust flag, and a saved run with an unknown thinking level never replaces the latest valid run.
- **Critical, e2e:** `launch_args` reach the child before the extension's flags. Owned flags, `--`, a bare `--agent-dir`, a trailing value flag, and a `model` of `--agent-dir` are rejected before any side effect.
- **Critical, e2e:** A resume that omits `launch_args` and `template` reuses the latest run's `launch_args`.
- **Critical, unit:** The `subagent` description never shows a template's API key given as `--api-key KEY` or `--api-key=KEY` in its `launchArgs`.
- **Critical, e2e:** A global template's `launchArgs` cannot load an extension, skill, prompt template, theme, agent directory, or system-prompt file from the project.
- **Critical, e2e:** A resume from another working directory than the child file's fails before a child starts.
- **High, e2e:** Tools that an earlier extension turns off at session start stay off after the session's registration.

History, leases, and ownership:

- **Critical, integration:** Malformed records, ambiguous ancestry, and a child file with another session ID are never accepted as the task's history, and reads never change the file.
- **High, integration:** After Pi completes a record that a killed child left unfinished, also inside a UTF-8 character, the task stays readable and resumable.
- **Critical, e2e:** Only the writer-lease holder writes a child file. A forked supervisor cannot resume a task while its child runs, also after the original supervisor is killed.
- **Critical, integration:** A lease contender never removes an entry that its holder replaced during the check, and a process that failed to remove its own entry can take the lease again.
- **Critical, e2e:** Only owned tasks receive input, a descendant's result reaches its owner, and only the launching supervisor can resume or abort a task.
- **Critical, e2e:** Child-controlled text in cards, dialogs, the panel, and the viewers emits no terminal-control sequences.
- **High, e2e:** A resume keeps the task ID, session ID, and session file and excludes later runs; after the lease writers exit, it removes their stale entries.
- **High, e2e:** Tree selection stops a running background task, leaves no process, and the old binding adds nothing to the new one.
- **High, integration:** Malformed or oversized child RPC lines fail the connection, and oversized or non-regular history and lease files are rejected without blocking.

Jobs:

- **Critical, e2e:** `job` uses `shellPath` and `shellCommandPrefix`, and starts no command when another extension owns `bash`.
- **Critical, integration:** The log reader refuses a file, symbolic link, or FIFO that replaced the log path, without blocking.
- **High, integration:** No member of a job's process group survives the job, including background processes of its shell.
- **High, e2e:** A job log ends at most 16 MiB, and its header counts exactly the output bytes it omitted.

Task panel and background waits:

- **High, e2e:** The panel refuses to open while `tui.select.cancel` has only **Ctrl+C**.
- **High, e2e:** **Ctrl+B** in the panel moves a running foreground task to the background, and its blocked `subagent` call returns.
- **High, e2e:** An abort from the panel force-stops a child that ignores it, leaves no child process, and the task's transcript shows the shell call's recorded abort result, not a substitute.
- **High, e2e:** A held job keeps the run waiting after the final reply, and its result continues the same run.
- **High, e2e:** **Esc** ends the wait for background results while the task continues, and its result then arrives as an idle continuation.

## Implementation constraints

Tests exercise these only in part, so a passing suite does not show that a constraint still holds. Read the section for the area you change.

### Tools, lifecycle, and capacity

- Tools and commands get the current session binding at each use and keep no reference.
- Register the tools in the extension factory, and again only when the docs, template list, delivery text, or exposure changed: with a `--tools` list, every registration reactivates the listed tools.
- Add a child's result instructions only through its [prompt part](../src/child/prompt.ts), never through a forced `systemPrompt`.
- Stop new work in the lifecycle shutdown revoke, and stop processes only in its cleanup.
- Hold a capacity slot until the child's exit and any forced stop end, also during forced shutdown. Claim an inactive task before waiting for capacity.
- State that must survive an extension reload in the same process (released lease entries, the active child run, the depth, the task ID) lives on `process` under `Symbol.for`.

### Delivery and usage

- During a busy run, send results only from `turn_end` after a `stop` or `toolUse` reply, with `triggerTurn: false`. Never use `deliverAs: "steer"`, because **Esc** clears the steering queue and restores only user text, or return `custom_message` drafts, because Pi commits them without `message_start` and `message_end`.
- `wakeIdle` queues every result after the first as `nextTurn` and sends the first with `triggerTurn` in one synchronous block, so no other run claims them.
- Never hold the run while delivery is suspended for a session change: the switch aborts and waits for idle, and the `agent_before_settle` wait has no abort signal.
- The job registry removes a job and publishes its result in one synchronous step, and `Run.returned` sets `callReturned` before it awaits statistics, so a hold or a returned call never misses a result.
- Usage reaches session totals only through each run's `pi-subagents.run` usage entry, also during shutdown cleanup. Tool results carry no usage, because Pi would count it twice.

### History and coordination

- The supervisor writes no task state while a run is live: a run without an `end` entry recovers as `cancelled`. `end.outcome` comes from the assistant events, because a child that ends with a provider error exits with code 0. `end.usage` subtracts the statistics read after `begin`, because Pi's cover the whole file.
- The writer lease exists because Pi makes entry IDs unique only among the entries that its own process loaded.
- Children and supervisors coordinate only on the RPC streams, through `ctx.ui.setStatus` with the reserved key and the reserved `/subagents` subcommands. `ctx.ui.input` drops a timed-out dialog only in the child. Keep a child's stdin open while a coordination request is pending.
- No `agent_settled` handler may wait for a coordination reply: Pi defers prompts until those handlers finish.

### Processes and jobs

- Stop jobs only at `session_tree` with a changed leaf and at `session_shutdown`, because a later extension can cancel a pre-event. Check that the branch still holds a job before saving its end or publishing its result, because an earlier extension's `session_tree` handler runs after the leaf moved.
- A job runs on its own abort controller, so a turn abort does not stop it. While the registry owns processes, a synchronous `process` `exit` listener kills them, because Pi's child cleanup does not cover them.
- Name a job's error, such as a signal or a log write failure, in the result body: the model never sees the result's details.
- Signal only IDs that cannot have been reused: `forceStop` sends nothing once Node recorded the exit and sends the first group signal synchronously, and `terminateTree` takes PIDs only from the live `ChildProcess` and current `ps` scans. `signalGroup` reads `EPERM` as denied, because macOS returns it for a group of zombies.
- Keep the child's stderr error listener after the cleanup-report wait times out: Node can emit `EPIPE` after the write callback.

### Untrusted input

- Bound launch arguments, template prompt paths, and descriptions before a run record is saved, and keep recovery's `RECORD_MAX_BYTES` check of the whole record.
- `TaskTree.accept` takes a descendant update from a direct child only for a task below that child that keeps its known parent.
- A template file error says only that the file is not valid JSON, because the parse error can contain its contents.
- Job logs sit at predictable temporary paths: create them with `wx+` and mode `0o600`, rewrite through the same handle, and compare `dev` and `ino` as `bigint`. A rewrite invalidates the header first and writes it last.

### Fixtures

- E2e tests hold a window open with a barrier file in `work/`, never with a timed wait.
- Fixture Pis run with `--approve`, so start each through libs' `createPiLaunch` in a validation workspace, take job commands only from the static `JOB_COMMANDS` in [provider.ts](../validation/provider.ts), and stub every `process.env` key in an in-process supervisor.

## Recheck on a Pi upgrade

No fingerprint, test, or type check covers this reliance on private Pi behaviour.

- `takeAgentDirs` in [tool-schema.ts](../src/tasks/tool-schema.ts) mirrors `takeAgentDirArg` in Pi's `dist/cli/agent-dir-arg.js`.
- `VALUE_FLAGS` lists every Pi flag that requires the next argument in Pi's `dist/cli/args.js` (`args[++i]`, or `i++` after a check), apart from flags that `checkLaunchArgs` refuses.
- `options` reads the value of every other `--flag` by Pi's rule for a flag that it does not know, in `dist/cli/args.js`: `--flag=value`, or the next argument unless that starts with `-` or `@`.
- `maskSecrets` hides only the value of `--api-key`, the one Pi flag that carries a secret.
- `createSession` in [session-file.ts](../src/history/session-file.ts) relies on Pi keeping the `parentSession` of a header-only file that `--session` opens (`_setSessionFile` in Pi's `dist/core/session-manager.js`). It reads `--session-dir` as Pi does: the last value counts (`dist/cli/args.js`), and an empty one counts as none (`dist/main.js`).
- `REMOTE_SOURCE` mirrors the prefixes that Pi's private `DefaultPackageManager.parseSource` reads as remote sources.
- `STOP_REASONS` in [run.ts](../src/child/run.ts) must equal pi-ai's `StopReason`; another value fails the run.
- [rpc-records.ts](../src/child/rpc-records.ts) and [entry-schema.ts](../src/history/entry-schema.ts) mirror Pi's RPC records and session entries, which Pi exports no schema for. Pi's `parseSessionEntries` and `SessionManager.open` are too permissive to replace them.
- `editorText` in [dialogs.ts](../src/child/dialogs.ts) copies the interactive editor's whitespace changes to detect an unchanged prefill.
- Pi reports a command as `handled` also when its handler throws, so `/subagents begin` must acknowledge through the coordination channel.
- A resume walks up past unanswered user and custom messages, because Pi moves a leaf that selects one to its parent, and past `custom` entries other than run markers, which a resumed child's extensions append before `begin` navigates.
- Pi creates a session directory only with its first session file, so `Run.begin` creates it before it takes the lease.
- Live runs are read from the child file: Pi answers an uncursored `get_entries` in one RPC record, which `ChildConnection` rejects above its 64 MiB limit.
- Only `agent_end` and `turn_end` have a live `ctx.signal`. No event announces queued input or follows a manual compaction once Pi is idle, so delivery polls `hasPendingMessages` and `isIdle`.
- Pi keeps `pi` active during awaited `session_shutdown` handlers, which the shutdown usage entries rely on.
- The `--last` digest skips the empty message that Pi saves after an abort during a tool call, and the thinking that it saves after an abort while thinking.
