# Subagent test coverage for maintainers

[Package](../README.md) · [Testing policy](../../../../docs/agents/testing.md#coverage)

This package tests [task](../GLOSSARY.md#tasks-and-processes) policy through real offline Pi [supervisors and RPC children](../GLOSSARY.md#tasks-and-processes); Pi owns host internals, and libs and utils own shared algorithms. An ID such as (J4) is a stable label of the invariant, which some test names cite.

## Must not regress

### Launch and tools

- **Critical, e2e:** Untrusted project settings cannot affect launch configuration, templates, or the `subagent` description, and cannot turn on `jobs`.
- **Critical, e2e:** Children receive the supervisor's project-trust flag. A newer saved run whose thinking level is not one of Pi's levels does not replace the task's latest valid run, so a resume cannot pass a value that takes that flag as an agent directory.
- **Critical, e2e:** A resume from a supervisor in another directory than the child file's fails before a child starts.
- **Critical, e2e:** `launch_args` reach the child argv before the extension's flags.
- **Critical, e2e:** In `launch_args`, flags owned by `model`, `thinking`, or `task_id`, `--`, a bare `--agent-dir`, and a last flag that needs a value, are rejected before any side effect, and so is a `model` of `--agent-dir`, so no launch argument takes the extension's flags. [Unit cases](../src/tasks/tool-schema.test.ts) cover a value flag that ends the arguments only after Pi takes out an `--agent-dir` pair.
- **Critical, e2e:** A resume that omits `launch_args` and `template` reuses the `launch_args` value that the task's latest run requested.
- **Critical, e2e:** A global template's `launchArgs` cannot make a child load an extension, skill, prompt template, or theme from the project, use an agent directory in the project, or read a project file into its system prompt, through a value that the extension resolves or a package source that Pi accepts: relative and package-like values that Pi reads as local paths resolve from the directory of the template's file, except `-e` values with an npm, git, or built-in prefix ([limitation](pi-compatibility.md#limitations)), and settings leave out a template whose `launchArgs` contain `--system-prompt` or `--append-system-prompt`. [Unit cases](../src/tasks/tool-schema.test.ts) cover path values that Pi reads only after it takes out the `--agent-dir` pairs, and [unit cases](../src/config.test.ts) cover Windows drive paths, which resolve to the drive that they name.
- **High, e2e:** When an extension that loads earlier turns `subagent`, `subagent_abort`, `job`, or `job_abort` off at session start, they stay off. The session-start registration with the session's docs and exposure does not turn them on again.

### Session changes

- **High, e2e:** Tree selection stops an owned running background task and leaves no child process, and the replaced binding's task cannot add its result or run entries to the replacement binding.

### History and leases

- **Critical, integration:** Invalid UTF-8 or JSON in complete child records, a record whose field has the wrong type, ambiguous ancestry, and a replaced child file with another session identity are never accepted as the recorded task's valid session.
- **Critical, integration:** Child-file reads leave the file bytes unchanged.
- **Critical, e2e:** Only one process, the holder of the [writer lease](../GLOSSARY.md#history), writes a task's child file. A forked supervisor cannot resume a task while the original child runs, also after the original supervisor is killed, and the rejected resume leaves the file unchanged.
- **Critical, integration:** After a release cannot remove its lease entry, the same process can take the lease again, and a lease that it holds still excludes another writer.
- **Critical, integration:** A contender for the writer lease never removes a lease entry that its holder replaced while the contender checked the entry's processes.
- **High, e2e:** Explicit resume keeps the task ID, session ID, and session file, continues the [selected run](../GLOSSARY.md#history) in the same [child file](../GLOSSARY.md#history), and excludes later runs.
- **High, e2e:** `show` of a selected earlier run leaves the child file unchanged.
- **High, e2e:** After the lease writers exit, the next resume succeeds and removes the stale lease entries.
- **High, integration:** History and lease reads reject oversized and non-regular files without blocking.

### Jobs

- **Critical, e2e:** (J4) `job` uses the `shellPath` and `shellCommandPrefix` settings.
- **Critical, e2e:** (J4) When another extension owns `bash`, `job` and `job_abort` are hidden, and a `job` call after a later `bash` registration starts no command.
- **Critical, integration:** (J5) The job log reader refuses a regular file, a symbolic link, or a FIFO that replaced the log path after the reader checked it, without blocking.
- **High, integration:** After a job's shell exits, no process in its process group remains alive, including background processes started by its shell.

### Input, routing, and commands

- **Critical, e2e:** (R2) Only owned tasks receive input: a foreign update of a held task fails and never reaches its conversation, and the owner's update reaches it once, with one completion.
- **Critical, e2e:** (R2) A descendant's result reaches its owning task, not the root supervisor.
- **Critical, e2e:** (R2) Only the supervisor that launched a task resumes it after it stops; ancestors and foreign supervisors cannot, and a foreign supervisor cannot abort it.
- **Critical, e2e:** Child-controlled text in cards, dialogs, the task panel, and the viewers cannot emit terminal-control sequences.
- **High, integration:** Malformed UTF-8 and oversized child RPC lines fail the connection, reject pending commands, and prevent later records in the same stream chunk from reaching subscribers.

## Not tested

- Late updates of a disposed or replaced task view, such as a child event or a delayed or failed file read, are below the severity bar, because they only change what the terminal shows.
- A delayed file read of an earlier run that completes after the next run starts is below the severity bar: the run reader discards a read with an earlier run ID, and without that check the earlier run would show for one refresh only.
- The failed step, exit code, and stderr in the result of a failed launch are below the severity bar, because the call still reports the launch as failed.
- Pi owns the wire format, prompt-disposition semantics, lineage, and its internal trust enforcement. The extension owns validation and bounds for records received from its child processes.
- macOS and Windows are not tested because the host scenarios run only on Linux. This includes a job shell whose `commandTransport` is `"env"`, such as Git Bash.
- Coordination-protocol races during settlement and stdin EOF, and reads of large branched child files, are not tested automatically. [ADR 0003](adr/0003-keep-task-history-in-child-sessions.md#runtime-checks) records the one-time probes and the open checks for these cases.
- A child that blocks shutdown can survive supervisor SIGKILL, because no independent watchdog exists to stop it.
- [Forced stops](shutdown.md) are not tested: a child that blocks shutdown, the SIGKILL grace for group members that ignore SIGTERM, the report and forwarding of a cleanup failure, and the state of a task after it. Each case waits out a multi-second grace period and needs a process in another process group.
- Turn aborts, `subagent_abort`, `job_abort`, capacity, foreground calls, templates beyond the global-template trust case, usage totals, restart recovery, `show` paging and its `--last` skips, child dialogs, and background and job delivery are not tested automatically. They fail visibly in the [terminal checks](validation.md), and the trust, ownership, and history invariants above do not depend on them.
- Session-change races are not tested: late input, commands, and completions of a replaced binding, a navigation or fork that another extension cancels, and a session change while the run waits for a held job.
- Active-task input while the child settles or exits, steering delivery, and the order of the replies that input follows are not tested. They need held windows in the child's lifecycle, which [ADR 0004](adr/0004-no-child-transport-seam.md) keeps out of process.
- Background and job delivery while the supervisor is busy, the configured [delivery timing](background-results.md#delivery-timing), retries of a failed reply, JSON mode, and the end of a child run with a running job are not tested.
- Closing child dialogs when a run is cancelled, the incomplete-tool warning on resume, job timeouts, a child session that grows past the history read limit, and usage after an extension reload or a graceful exit are below the severity bar, because each fails visibly or affects only display and accounting.
- A path alias of a child file is not tested: the writer lease uses the canonical path, and the `run` entries record one path.
- The wording of the `subagent` guidance and of a child's [result instructions](children.md#result-instructions) is below the severity bar. The libs [prompt-parts](../../../libs/src/prompt-parts/index.ts) coordinator owns where the instructions appear in the system prompt.
- `--prompt-template` and `--theme` values in template `launchArgs` are not tested separately, because they take the same resolution as the `--skill` value that the test of the global-template invariant uses.
- The exact launch-argument display, including its `\u` escapes, is not tested. `displayText` already removes terminal controls; the escapes only keep values exact and stop text-direction reordering.
- These display details are below the severity bar: card appearance, the activity that cards and panel rows name, task-list pagination, the panel shortcut, job card appearance, the widget's job count, panel job rows, the job log viewer's appearance, and the template name before the task label. So is the template's `background` value, because the call's result shows at once whether the task runs in the background.
- A job process that leaves its process group is not tested because job cleanup does not stop it.
- A child whose [output pipes](shutdown.md#output-pipes) the supervisor closes before EOF is not tested, because the case needs a process outside the stopped group that holds the pipes; the run then fails or stays cancelled instead of completing.
- Aborts from the task panel and its viewers are not tested. They pass the selected task or job to the same `Tasks.abort` and `Jobs.abort` calls as `/subagents abort` and `job_abort`.
- A running job's on-disk log at its byte cap is not tested automatically; the [job log retention check](validation.md#job-log-retention) covers it by hand.
- A cancelled session switch and a cancelled or failed branch summary are not tested.

## Manual checks

For cards, the task panel, viewers, the widget, and command output in a terminal, use the [terminal checks](validation.md).
