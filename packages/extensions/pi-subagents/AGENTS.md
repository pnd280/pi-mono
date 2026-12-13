# [pi-subagents](README.md) development

Start at [index.ts](src/index.ts) and the [session binding](src/binding.ts).

## Boundaries

- Talk to children through `ChildConnection`. Pi's `RpcClient` cannot answer child dialogs or stop process trees, and its environment merging breaks fixture isolation.
- [index.ts](src/index.ts) only maps Pi events, tools, and commands to the session binding. Tools and commands get the current binding at each use and keep no reference.
- Register the tools in the extension factory. Register again only when the docs, template list, delivery text, or exposure changed: with a `--tools` list, every registration reactivates the listed tools.
- Add a child's result instructions only through its [prompt part](src/child/prompt.ts). Never force `systemPrompt`.
- Claim the panel shortcut through the lifecycle startup arrival, not `registerShortcut`. Stop new work in the lifecycle shutdown revoke and stop processes only in its cleanup.
- Hold a capacity slot until the child's exit and any forced stop end, also during forced shutdown. Claim an inactive task before waiting for capacity.
- No `agent_settled` handler may wait for a coordination reply: Pi defers prompts until those handlers finish.
- [contract.ts](src/contract.ts) is what pi-tool-display imports: keep it and its imports free of I/O, registration, and Pi runtime code.
- E2e tests hold windows with barrier files in `work/`, never sleeps, and read the depth from `processDepth`, because the depth variable is removed at load.
- Fixture Pis run with `--approve`, so start each through libs' `createPiLaunch` in a validation workspace, take job commands only from the static `JOB_COMMANDS` in [provider.ts](validation/provider.ts), and stub every `process.env` key in an in-process supervisor. Teardown records the remaining fixture processes before it kills them, and asserts that none remained.

## Delivery and usage

- During a busy run, send results only from `turn_end` after a `stop` or `toolUse` reply, with `triggerTurn: false`. Never use `deliverAs: "steer"`, because **Esc** clears the steering queue and restores only user text, or return `custom_message` drafts, because Pi commits them without `message_start` and `message_end`.
- `wakeIdle` queues every result after the first as `nextTurn` and sends the first with `triggerTurn` in one synchronous block, so no other run claims them.
- Never hold the run while delivery is suspended for a session change: the switch aborts and waits for idle, and the `agent_before_settle` wait has no abort signal.
- The job registry removes a job and publishes its result in one synchronous step, and `Run.returned` sets `callReturned` before it awaits statistics, so a hold or a returned call never misses a result.
- Usage reaches session totals only through each run's `pi-subagents.run` usage entry, also during shutdown cleanup. Tool results carry no usage, because Pi would count it twice.

## History and leases

- The supervisor writes no task state while a run is live: a run without an `end` entry recovers as `cancelled`. `end.outcome` comes from the assistant events, because a child that ends with a provider error exits with code 0, and `end.usage` subtracts the statistics read after `begin`, because Pi's cover the whole file.
- Only the writer-lease holder writes a child file, because Pi makes entry IDs unique only among the entries that its own process loaded. A contender deletes a dead entry only while its device and inode match the checked one, and `WriterLease` serialises entry writes and removals.
- State that must survive an extension reload in the same process, such as released lease entries, the active child run, the depth, and the task ID, lives on `process` under `Symbol.for`.
- Children and supervisors coordinate only on the RPC streams, through `ctx.ui.setStatus` with the reserved key and reserved `/subagents` subcommands. Never use `ctx.ui.input`, which drops a timed-out dialog only in the child, and never close a child's stdin while a coordination request is pending.

## Processes and jobs

- Stop jobs only at `session_tree` with a changed leaf and at `session_shutdown`, because a later extension can cancel a pre-event. Check that the branch still holds a job before saving its end or publishing its result, because an earlier extension's `session_tree` handler runs after the leaf moved.
- A job owns its abort controller, so a turn abort does not stop it, and stays active until its process group is gone. While the registry owns processes, a synchronous `process` `exit` listener kills them, because Pi's child cleanup does not cover them.
- Name a job's error, such as a signal or a log write failure, in the result body: the model never sees the result's details.
- Signal only IDs that cannot have been reused: `forceStop` sends nothing once Node recorded the exit and sends the first group signal synchronously, and `terminateTree` takes PIDs only from the live `ChildProcess` and current `ps` scans. `signalGroup` reads `EPERM` as denied, because macOS returns it for a group of zombies.
- Keep the child's stderr error listener after the cleanup-report wait times out: Node can emit `EPIPE` after the write callback.

## Untrusted input

- Bound launch arguments, template prompt paths, and descriptions before a run record is saved, and keep recovery's `RECORD_MAX_BYTES` check of the whole record.
- `TaskTree.accept` takes a descendant update from a direct child only for a task below that child that keeps its known parent.
- A template file error says only that the file is not valid JSON, because the parse error can contain its contents.
- Job logs sit at predictable temporary paths: create them with `wx+` and mode `0o600` and rewrite through the same handle. `readLogTail` compares the handle's `dev` and `ino` with `lstat` as `bigint`. A rewrite invalidates the header first and writes it last.

## Private Pi behaviour

Nothing checks these copies of Pi internals; recheck each on a Pi update.

- `takeAgentDirs` in [tool-schema.ts](src/tasks/tool-schema.ts) mirrors `takeAgentDirArg` in Pi's `dist/cli/agent-dir-arg.js`.
- `VALUE_FLAGS` lists every Pi flag that requires the next argument in Pi's `dist/cli/args.js` (`args[++i]`, or `i++` after a check), apart from flags that `checkLaunchArgs` refuses.
- `options` reads the value of every other `--flag` by Pi's rule for a flag that it does not know, in `dist/cli/args.js`: `--flag=value`, or the next argument unless that starts with `-` or `@`.
- `maskSecrets` hides only the value of `--api-key`, the one Pi flag that carries a secret.
- `createSession` in [session-file.ts](src/history/session-file.ts) relies on Pi keeping the `parentSession` of a header-only file that `--session` opens (`_setSessionFile` in Pi's `dist/core/session-manager.js`). It reads `--session-dir` as Pi does: the last value counts (`dist/cli/args.js`), and an empty one counts as none (`dist/main.js`).
- `REMOTE_SOURCE` mirrors the prefixes that Pi's private `DefaultPackageManager.parseSource` reads as remote sources.
- `STOP_REASONS` in [run.ts](src/child/run.ts) must equal pi-ai's `StopReason`; another value fails the run.
- [rpc-records.ts](src/child/rpc-records.ts) and [entry-schema.ts](src/history/entry-schema.ts) mirror Pi's RPC records and session entries, which Pi exports no schema for. Do not substitute Pi's permissive `parseSessionEntries` or `SessionManager.open`.
- `editorText` in [dialogs.ts](src/child/dialogs.ts) copies the interactive editor's whitespace changes to detect an unchanged prefill.
- Pi reports a command as `handled` also when its handler throws, so `/subagents begin` must acknowledge through the coordination channel.
- A resume walks up past unanswered user and custom messages, because Pi moves a leaf that selects one to its parent, and past `custom` entries other than run markers, which a resumed child's extensions append before `begin` navigates.
- Pi creates a session directory only with its first session file, so `Run.begin` creates it before it takes the lease.
- Live runs are read from the child file: Pi answers an uncursored `get_entries` in one RPC record, which fails near the 64 MiB record limit.
- Only `agent_end` and `turn_end` have a live `ctx.signal`. No event announces queued input or follows a manual compaction once Pi is idle, so delivery polls `hasPendingMessages` and `isIdle`.
- Pi keeps `pi` active during awaited `session_shutdown` handlers, which the shutdown usage entries rely on.
- The `--last` digest skips the empty message that Pi saves after an abort during a tool call, and the thinking that it saves after an abort while thinking.
