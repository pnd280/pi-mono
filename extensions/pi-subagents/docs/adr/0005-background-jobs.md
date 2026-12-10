# Run background jobs beside Pi's bash

[pi-subagents](../../README.md) · [Background jobs](../jobs.md)

A model needs long commands, such as builds, test runs, servers, and watchers, to run while it continues its work. A [job](../../GLOSSARY.md#tasks-and-processes) is such a command. It has its own `job` and `job_abort` tools, its own registry, and its own session entries. Built-in `bash` does not change.

[ADR 0007](0007-own-job-processes-and-bound-logs.md) replaced this decision's runner and full-output log policy, and [ADR 0008](0008-hold-run-for-marked-jobs.md) replaced its decisions that jobs never hold the run and that the working message does not show jobs. Those decisions are left out below.

## Decision

- `job` runs the command with Pi's public `createBashToolDefinition`. The job owns its abort controller, so a turn abort does not stop it, and `job_abort` aborts that controller.
- Task and job results share the delivery queue and the delivery boundaries of [ADR 0006](0006-deliver-background-results-at-turn-end.md).
- The result body names the job's error, such as `terminated by SIGTERM` or a log write failure, before the log file path. A numeric exit of 143 alone carries no signal error, because only a shell that a signal ended names that signal. Pi gives the result's details only to the interface. Without this line, the model sees a log write failure only as `failed` with exit code 0. Pi's text already names a plain exit code, a timeout, an abort, or a start failure, so the body does not repeat these.
- Jobs stop only when a session change is final: at `session_tree` with a changed leaf and at `session_shutdown`. The pre-events do not stop jobs, because a later extension can cancel them.

## Considered options

- Overriding `bash` with `background` and `delivery` parameters was rejected. pi-tool-display identifies native tools by object identity and `sourceInfo.source === "builtin"`, so an override loses its native shell cards and live previews. The override also needs a new libs contract, changes to the pi-tool-display host tests, and handling for codemode and for other extensions that override `bash`.
- Letting the model start a process with `bash` and stop it by PID was rejected. Pi does not expose the PID, so this needs our own spawn and loses Pi's exit cleanup, and the supervisor cannot drop the result of the model's own kill. [ADR 0007](0007-own-job-processes-and-bound-logs.md#rejected-options) gives the process-group reasons.
- Holding the run like ADR 0001 for every job was rejected. A server or a watcher does not exit, so the supervisor would stay busy without end, and a child would never return.

## Consequences

- A run settles while its jobs without `hold_run` run, and each job result can start one more model request.
- A job that ends between a pre-event and its final event adds its end entry to the old branch. If the change becomes final, its pending result is dropped. If an extension cancels the change, the result waits for the next run.
- Cleanup stops only the shell's process group. A process that leaves the group continues after its job stops; see [job limits](../jobs.md#limits).
