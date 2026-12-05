# Task history and branches

[pi-subagents](../README.md) · [Glossary](../GLOSSARY.md)

Task state belongs to the supervisor's [selected ancestry](../GLOSSARY.md#history), and each task's conversation lives in one child file. The decision is in [ADR 0003](adr/0003-keep-task-history-in-child-sessions.md).

## Branch changes

Tree navigation that changes the branch tip, a parent-session fork, and a session switch immediately force-stop all owned running subtrees, including background work. Selecting the current leaf leaves tasks running, unless it is a user or custom message: Pi then moves the leaf to the message's parent, so the tasks stop. Sending ordinary messages leaves tasks running. Restored tasks are stopped; they never restart automatically.

The tasks stop before the change, so they also stop when another extension cancels the change, or when a branch summary is cancelled or fails. Their runs show as `cancelled`. The supervisor can launch and resume tasks again at once on the same ancestry, and [jobs](jobs.md#stop-a-job) continue.

## Runs and entries

A task keeps one child session file for its whole life, and that file is the only copy of its conversation. The `session_file` field of [`/subagents list`](commands.md#task-pages) gives its full path. A run is one child process, from launch to exit.

- The supervisor saves a `run` entry when a child starts and an `end` entry when it exits; it saves no other task state.
- The latest valid run of a task on the selected ancestry sets its state. The supervisor skips a `run` entry that does not match the run record's schema, such as one whose thinking level is not one of Pi's levels, or that names another child file than the task's earlier runs.
- A run without an `end` on that ancestry, such as a run stopped by navigation, supervisor exit, or a crash, shows as `cancelled` with unknown usage for that run. [Usage accounting](background-results.md#usage-accounting) says when such a run still adds its [run usage](../GLOSSARY.md#results) to the supervising session.

A run's history is the same on every parent branch. A parent branch that forked during a run shows the whole run as `cancelled`, including output and descendants after the fork point.

A child's descendants come from the `run` and `end` entries in its own session file; while the child runs, the descendants of its current run come from its live updates instead. `list`, `show`, and the open task panel read these files again, so they also show descendants that another process adds.

## Resume

Explicit resume continues the task's latest valid run on the selected ancestry, in the same child file as a new branch. Later runs, and user or custom messages that the run did not answer, are not part of the resumed context. `task_id`, `session_id`, and `session_file` stay the same for every run. A running child cannot navigate its tree, fork, or switch sessions.

Pi opens the child file in the working directory that the file records, and the child takes the supervisor's project-trust decision. So a resume fails before the writer lease or a child starts when that directory is not the supervisor's working directory, for example after a fork of the supervisor session in another directory. The check compares real paths, so a symbolic link to the directory matches.

An interrupted tool cycle produces a warning: old calls are not replayed automatically, completed effects remain, and the model can request the operation again. Only calls without a result produce it, and only in the run's last response that did not fail or abort. Pi does not run the calls of a failed or aborted response. Since Pi 1.6.0, an abort gives every call that it skips an "Operation aborted" result, so the warning appears only when a child process was killed during a tool call.

## Writer lease

While a run is live, a `<session_file>.lease/` directory names its supervisor and child processes. A resume fails with "Task is running in another process" while a process named in the lease is live, such as a child that outlived its supervisor. The supervisor removes the directory when the child exits.

- A crash can leave a `<session_file>.lease/` directory behind. A later resume removes stale entries when all the processes they name are dead. If another process replaces an entry during this check, that resume fails. Thus the check cannot remove a newer entry that names a live child.
- An unreadable or malformed lease entry prevents resume. Lease entries must be regular files of at most 1 KiB.
- On Linux, an exited process that its parent has not reaped is not live.
- A reused process ID can block a resume until that process exits.
- If the supervisor cannot remove its lease entry when the child exits, its own next resume of the task removes it. A resume from another supervisor fails until this supervisor exits.
- The supervisor keeps the list of such entries on `process` for the life of the process, because Pi reloads extension modules and a list in a module would be lost.
- The lease protects only cooperating supervisors; a manual `pi --session` on a child file is not covered.

## Manual changes

Editing or deleting a child file changes or removes the task's history. Continuing a child file manually extends the run that wrote its last entry. User-requested branch summaries can carry information from the branch being left, but summaries never supply task ownership.

History reads and resume check that the file's session ID matches the task. Invalid UTF-8 or malformed JSON in a complete line, an entry with a wrong field type, duplicate entry IDs, and missing or forward parent links make the history unavailable. An unfinished final line is ignored because a live child can still be writing it. Readers never repair or write the child file.

## Limits

- Task entries over 1 MiB are ignored during recovery.
- History reads accept only regular files and are limited to 64 MiB for each child file. The same limit applies to each RPC record from a running child. A running child's history also comes from its file, so a child whose file grows past the limit still finishes its task, but its history shows as unavailable and the task can no longer be resumed.
- A running child's history shows an entry once Pi writes it to the file. Pi creates a new child's file only with its first message, so the history of a new task is empty until then; the viewer still shows the reply that the child streams.
