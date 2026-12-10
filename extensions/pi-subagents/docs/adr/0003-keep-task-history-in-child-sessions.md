# Keep task history only in child sessions

[pi-subagents](../../README.md) · [Task history](../history.md)

The Pi behaviours that this decision depends on were checked against Pi 1.0.2; see [Runtime checks](#runtime-checks). This decision replaces checkpoints, resume copies, ownership transfer, and persisted relay records, and it keeps no reader for the earlier records.

Before this decision, task history cost a full copy for each child message. Each child `message_end` and each relayed descendant record took a `get_entries` snapshot, wrote a new checkpoint file under `<agentDir>/pi-subagents/checkpoints/`, and appended a complete task record to the supervisor session. Nested supervisors repeated this for every descendant change, and each resume copied the child conversation into a new session file. Nothing deleted these files. On one Linux workstation, the directory held 3.6 GB in 4,793 files, and one supervisor session with 16 runs held 2,244 task and relay entries (2.2 MB).

Pi session files are append-only trees with stable entry IDs. Normal writes only append, and Pi rewrites a file only to initialise an empty file or to migrate an older format. A child's own session file can therefore be the only copy of its history, and the supervisor needs to store only what that file cannot show.

## Decision

Each task keeps one child session file for its whole life. A run is one child process, from launch to exit. The supervisor writes two small entries for each run, the child writes one marker for each run, and processes coordinate through the RPC streams without persisting anything. A transient lease prevents two processes from writing to one child file.

### Records

| Writer     | Custom entry          | When                                                         | Content                                                                                                                                                               |
| ---------- | --------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Child      | `pi-subagents.marker` | Start of each run, before the work prompt                    | `run_id`                                                                                                                                                              |
| Supervisor | `pi-subagents.run`    | After the child acknowledges `begin`, before the work prompt | `task_id`, `run_id`, `previous_run_id`, `session_file`, `session_id`, `description`, requested `model`, `thinking`, and `launch_args`, `background`, and `started_at` |
| Supervisor | `pi-subagents.end`    | After the supervisor observes the child process exit         | `run_id`, `outcome`, a bounded `error`, `ended_at`, `usage`, `context`, `cache_hit`, and the final `model`, `thinking`, and `background`                              |

- A supervisor writes no task state while a run is active. Live usage, context, activity, model changes, and background promotion stay in memory until `end`.
- [ADR 0013](0013-count-run-usage-at-run-end.md) sets the usage policy. `end.usage` is the child's `get_session_stats` totals at collection minus a baseline taken after `begin`. Pi's statistics cover every entry in the file, including earlier runs and abandoned branches, so the baseline is required. The field is absent when the supervisor could not read the final statistics, such as after a forced stop.
- `end.outcome` comes from the existing outcome classifier, not from the exit code. A child that ends with a provider error or an aborted response still exits with code 0 after stdin EOF.

### Run lifecycle

1. The supervisor claims a new task, or an inactive direct task, and reserves capacity as it does now.
2. For a resume, the supervisor checks the child file, takes the [writer lease](#writer-lease) for it, and checks the file again under the lease. Each check finds that the file exists, that its header has the recorded session ID, and that its header's working directory is the supervisor's. The first check refuses a file of another directory before the lease exists.
3. The supervisor spawns the child in RPC mode with `-e <entry>` and, for a resume, `--session <file>`. The entry is the source path that Pi reports for the supervisor's own `subagents` command; [what a child inherits](../children.md#what-a-child-inherits) gives the loading rules.
4. The supervisor checks through `get_commands` that the child has the `subagents` command, then sends the reserved `/subagents begin` subcommand with the run ID and, for a resume, the ID of the task's latest run on the supervisor's branch. The child moves to the effective leaf, appends the marker, blocks later navigation, and returns an acknowledgement through the [coordination channel](#coordination). The acknowledgement contains the protocol version, run ID, session ID, session file, marker ID, and effective leaf. A missing acknowledgement fails the launch. A `handled` prompt response is not success, because Pi reports `handled` even when a command handler throws.
5. For a new task, [`Run.begin`](../../src/tasks/run.ts) creates the reported session file's parent directory before acquiring its writer lease. No other process can know that path before the `run` entry exists.
6. The supervisor reads the usage baseline, appends `run`, and sends the work prompt. Only the work prompt arms completion; administrative subcommands never do.
7. At completion, the supervisor takes the final text from the child's assistant events, reads the statistics, checks that no accepted input made them stale, closes stdin, and waits for the exit. Then it appends the run's usage entry ([ADR 0013](0013-count-run-usage-at-run-end.md)) and `end`, and releases the lease and the capacity slot.

The resume target is the final leaf of that latest run, as defined under [History](#history). The child finds it in the file that Pi has already loaded. When the selected entry is a user or custom message, Pi moves the leaf back one entry, to that message's parent, so tree navigation cannot pass several unanswered messages. The child therefore walks up from the target past unanswered user and custom messages and trailing model, thinking-level, session-info, and label entries ([`resumePoint`](../../src/history/sessions.ts)). The walk stops at the run's marker at the latest, because a marker is a custom entry, not a custom message. The child navigates only when the effective leaf differs from the current leaf. Navigation without a summary appends no entry.

For a new task, Pi keeps the marker in memory until the work prompt is persisted. If the child stops before that, the file does not exist, and the run cannot be resumed.

### History

- A task's runs on a branch are its `run` entries on the supervisor's selected ancestry. The latest of them sets the task state: running while its process is live in this binding, `end.outcome` when an `end` exists on the branch, and otherwise `cancelled`.
- A run's entries are the child-file entries whose nearest marker ancestor is that run's marker. The run's final leaf is the last appended entry among the run's entries. The supervisor does not record the leaf, because Pi's RPC stream reports message entries without their IDs.
- After `begin`, the child extension cancels tree navigation, fork, and session switch, including the RPC `fork` and `new_session` commands. A run is therefore one chain that cannot leave its marker's subtree, and the rule above has one answer.
- The viewer and `show` read the ancestry from the child file's root to the run's final leaf. One run reader supplies it from the child file, also while the run is live ([file-only history update](#file-only-history-update)). A view keeps one transcript for each run of its task. Cursors and `--last` stay on that ancestry ([transcript digests](../commands.md#transcript-digests)).
- A child's file is also its supervisor session. Its descendants are the `run` entries on the ancestry of the child's selected run. The panel, `list`, and `show` read descendant files recursively on demand, and they cache each parsed file by path, size, modification time, device, inode, and change time, so a replaced file with the same size and modification time does not reuse the earlier parsed session. The open panel reads them again every second, because a child that runs in another process can add descendants. A record from a live update or from this binding's own run replaces a record read from a file. A file names a run before the run's live update arrives, so the read of an active task stops at its run's marker, and that run's descendants come only from live updates.

### Writer lease

Pi does not lock session files, and a child can outlive its supervisor until it sees stdin EOF. A parent fork, or a second process on the same parent session, can therefore try to resume a task while its child still writes the file. Each run's entries would stay separable by marker, but Pi makes each entry ID unique only among the entries that its own process has loaded. The ID has 8 hexadecimal characters, so two writers can create the same ID and make the tree ambiguous. The lease prevents a second writer without reclaiming another process's lock.

- The lease is the directory `<canonical child file>.lease/`. Each contender publishes an entry with a random name, through a temporary file and a rename. The entry lists the contender's supervisor PID. Then the contender lists the directory.
- A contender holds the lease when no other entry names a live process. An entry that it cannot parse counts as live. A signal still reaches an exited process until its parent reaps it, so on Linux the contender also reads the process state; a zombie is not live. Otherwise it removes its own entry, and the launch fails with "Task is running in another process".
- Any contender can delete an entry whose processes are all dead, after it checks that the entry's current device and inode match the opened entry whose process IDs it checked. A holder can replace its entry to add a live child before the supervisor exits, so if the identity changed, acquisition fails instead of deleting that replacement.
- Right after spawn, the holder atomically replaces its entry to add the child PID. When it observes the child exit, it removes its entry and then the empty directory.
- If the holder cannot remove its entry, such as on Windows while a virus scanner has it open, the process remembers the entry as released. It keeps this list on `process` for the life of the process, because Pi reloads extension modules and a list in a module would be lost. Its own next contender for the file deletes the entry instead of counting it as live. Other processes still count it as live until this process exits.
- Two simultaneous contenders can both fail, but two holders are impossible, because the later listing always sees the earlier contender's live entry.
- PID reuse can make a dead entry look live and block a resume until that process exits. It cannot admit a second writer.

### Coordination

Coordination messages travel only on the RPC streams and are never persisted. A child sends `ctx.ui.setStatus` with a reserved key and JSON text, and a supervisor sends reserved `/subagents` subcommands through `prompt`; [protocol.ts](../../src/coordination/protocol.ts) and [relay.ts](../../src/coordination/relay.ts) define the messages.

- Pi runs an extension command immediately, even while the child streams, and adds no message for it. While the child runs `agent_settled` handlers, Pi defers prompts until the handlers finish, so no `agent_settled` handler may wait for a coordination reply.
- The supervisor intercepts reserved status records before dialog forwarding. It checks the existing byte limits before parsing, validates the schema, and accepts records only from a connection with an active run. A child accepts reserved subcommands only when it runs as a child.
- Every request has an ID bound to its connection and run. Capacity uses a request, a grant or denial, and an idempotent release. A child that no longer wants a grant releases it, and the supervisor releases every slot of a child subtree when that child process exits. Each supervisor keeps one record of a live slot request and drops a request with the same ID without a reply or forward, because a reply would answer the first request.
- Slot requests do not use `ctx.ui.input`. A timed-out or aborted dialog is removed only in the child, and Pi ignores a later answer, so the supervisor could not learn that a grant was refused.
- Active-descendant input keeps the existing rule: it retries only when no prompt was sent. A lost reply is reported, not retried.
- A descendant update carries the descendant's full in-memory task record and is sent at most every 100 ms. The start and end of a run are sent at once, so a slot request cannot arrive before its task's record. Viewers of a descendant read its file again when its record changes.
- The supervisor does not close a child's stdin while a coordination request with that child is pending.

### Ownership

A supervisor resumes only its direct tasks. Inactive descendants are read-only, and input and abort still reach active owned descendants through the live route.

## Considered options

| Option                                                                | Assessment                                                                                                                                                                                           |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Write checkpoints only at run end                                     | Each run would still store a full copy, each resume would still copy the file, and a crash would lose the whole run.                                                                                 |
| Resume into a forked file that contains only the selected branch      | This needs no lease, but it still copies the branch on every resume.                                                                                                                                 |
| Pin the child leaf in the supervisor session after each child message | This keeps exact history at parent fork points, but the supervisor session again grows with every child message.                                                                                     |
| Keep persisted relay records                                          | Each descendant change would still add an entry to every ancestor session.                                                                                                                           |
| Use a socket as the lease                                             | The operating system releases it at exit, but a stale socket file cannot be replaced without a race, and socket paths have length limits.                                                            |
| Keep adoption without transfer records                                | Two owners would continue one task ID on divergent branches of one file. A later operation can branch an inactive descendant into a new task of the caller in the same file without a format change. |
| Derive run usage from the child file                                  | Interrupted runs would get a usage value, but a second calculation could disagree with the statistics delta that the `end` entry records.                                                            |

## Consequences

[Task history and branches](../history.md) and [what a child inherits](../children.md#what-a-child-inherits) state the user-visible contract changes. Runs stopped by navigation, fork, session switch, supervisor exit, or a crash have no `end` on their branch, which avoids task-state writes after Pi starts to replace or close the session. Restored rows show the model, thinking level, and background state from `end`, or the launch values when the run has no `end`.

For the measured session, the supervisor would store 32 small entries instead of 2,244. Nothing would remain under `<agentDir>/pi-subagents/`, and lease directories would exist only while runs are live.

### File-only history update

Update, 2026-12-05: the run reader no longer requests a live child's entries over RPC.

- The viewer and `show` read a live run from the child file, through the same bounded reader as other runs. The first `get_entries` request of a run has no cursor, so Pi returned the whole session in one RPC record, and a session near the 64 MiB record limit failed the child's connection and its task. A file over the limit now only makes the history unavailable.
- RPC events still drive the streaming reply, tool progress, and automatic transcript refreshes. A new task has no saved history until Pi creates the file with its first user or assistant message. See the [Pi append order](../pi-compatibility.md#rpc-and-results).
- Automatic transcript refreshes read the file only while that transcript view is open. Commands, descendant discovery, and resume also read the file without a transcript view. The reader's cache skips an unchanged file. It reads a changed file again in full, up to the limit.

## Runtime checks

A temporary probe drove offline Pi 1.0.2 RPC children with a test extension. It confirmed the deferred first write, the resume leaf, the navigation boundary, extension binding, cumulative statistics, command timing, and extension loading that the [compatibility checklist](../pi-compatibility.md#rpc-and-results) now lists. After the work prompt, the file started with the model and thinking entries, then the marker. The same entry path in settings and `-e`, also as a directory in settings, gave one registration, and a successful `new_session` rebound the extension. A source path in `-e` with the package path in settings stopped Pi at startup with "Duplicate working-message id". Source inspection showed that Pi emits `entry_appended` for custom entries, context edits, and boundary drafts, not for messages.

Later one-time probes gave the results below. For the current verification scope and the results of each Pi upgrade, use the [compatibility checklist](../pi-compatibility.md).

### Protocol races

A one-time probe ran 3,000 random timings of slot requests, cancellations, and exits through three relays. Grants arrived after cancellation 1,156 times, and 3,325 replies to closing children failed. No slot leaked, and admission never exceeded capacity. A child writes its control reply to stdout before Pi writes the command response, so the stream keeps their order.

### Reader cost

A one-time probe read a 54 MiB child file with 1,143 branched runs, nested run records, and a partial last line that ended inside a multibyte character. The first read took about 190 ms and 53 MiB of heap; a cached read took about 1 ms. The reader ignored the partial line, each run resumed at its final leaf, and a file over the 64 MiB limit was unavailable.
