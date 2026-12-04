# pi-subagents decision records

[pi-subagents](../../README.md) · [Development](../../AGENTS.md)

These architecture decision records (ADRs) hold the reasons behind the package's design. Read the ADR for the area that you change before you change the behaviour that it records. A later ADR states which earlier decision it supersedes or extends.

## Tasks and history

- [Keep task history only in child sessions](0003-keep-task-history-in-child-sessions.md): child files as the only task history, per-run records, the writer lease, and the run lifecycle.
- [Treat stored history, child records, and job files as untrusted input](0009-treat-child-and-job-files-as-untrusted-input.md): run record size budgets, descendant records, template parse warnings, lease entry ordering, and job log files.

## Children and processes

- [Keep the child process without a transport seam](0004-no-child-transport-seam.md): why `ChildRun` talks to Pi directly instead of through a transport port.
- [Reduce the risk of signalling reused process and group IDs](0010-reduce-process-id-reuse-risk-in-group-stops.md): how process-group and tree stops narrow, but do not close, the window for signalling a reused ID.

## Background results

- [Hold the supervisor's run until the first background result](0001-hold-run-for-background-results.md): the `agent_end` wait that delivers results within the prepared run.
- [Count late background usage with a session-manager patch](0002-count-late-background-usage.md): superseded by ADR 0013.
- [Count each run's usage once at run end](0013-count-run-usage-at-run-end.md): one `pi-subagents.run` usage entry per run, written also during shutdown cleanup, and live nested totals from child usage entries; supersedes ADR 0002.
- [Deliver background results at the end of each turn](0006-deliver-background-results-at-turn-end.md): delivery at turn end instead of only after the final reply.
- [Order background results at delivery and session boundaries](0011-order-results-at-delivery-and-session-boundaries.md): idle wakes, manual compaction, moved leaves, and background call returns.

## Jobs

- [Run background jobs beside Pi's bash, without holding the run](0005-background-jobs.md): the `job` and `job_abort` tools, their registry, and their session entries.
- [Own job processes through cleanup and bound their logs](0007-own-job-processes-and-bound-logs.md): job process ownership and bounded logs, superseding the runner and log policy of ADR 0005.
- [Hold the run for jobs that the model marks](0008-hold-run-for-marked-jobs.md): the `hold_run` wait and jobs in the working message, superseding two decisions of ADR 0005.

## Testing

- [Isolate e2e fixtures from real projects and host state](0012-isolate-e2e-fixtures-from-real-projects-and-host-state.md): the workspace marker, fixed scenarios, environment isolation, and leak checks of the e2e harness.
