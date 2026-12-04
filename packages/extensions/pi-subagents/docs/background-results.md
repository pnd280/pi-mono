# Background results

[pi-subagents](../README.md) · [Glossary](../GLOSSARY.md)

A [background result](../GLOSSARY.md#results) delivers a finished background task or [job](jobs.md) to its supervisor.

The decisions are in [ADR 0001](adr/0001-hold-run-for-background-results.md) and [ADR 0006](adr/0006-deliver-background-results-at-turn-end.md).

## Delivery timing

The [`resultDelivery`](../README.md#configuration) setting chooses when a ready result joins the run of a busy supervisor:

- With `turn_end` (the default), the result joins after the model's reply and its tool calls, before the next model request.
- With `settle`, the result joins after the model's final reply.

Delivery at the end of a turn skips failed, aborted, and length-truncated replies, so that Pi can retry or recover first.

With `resultDelivery` set to `turn_end`, a result is part of more model requests than with `settle`. A large result, such as a 50 KiB job tail, then uses more input tokens and can make compaction start earlier.

## Waiting for background results

In all modes, a supervisor stays busy after a normal reply while its direct background tasks or its [held jobs](jobs.md#held-jobs) run. Each time one of them finishes, its result continues the same run before the supervisor waits for the next one.

- New input or an abort ends the wait after a normal reply. The tasks and jobs continue, and a later result starts a new turn when the supervisor is idle.
- A child consumes the results of its background descendants before returning.
- Print and JSON supervisors wait before exiting.
- The waiting time counts as busy time, for example in `pi-agent-summary`, and commands that need an idle session are blocked until the wait ends.

In TUI mode, the working message shows "Waiting for background results" during the wait. `/working-message` lists it as "Background wait" (saved as `pi-subagents.waiting`). To change its position, run `/working-message` and save; see [working-message ordering](../../../libs/src/working-message/ordering.md#settings-menu).

Edge cases:

- A reply that fails and that Pi retries does not wait.
- If Pi does not recover an error or length-truncated reply, children and print or JSON supervisors still wait for background results. An abort cannot interrupt this wait.

Supervisors do not wait for jobs without `hold_run`; see [job results](jobs.md#job-results).

## Usage accounting

When a run ends, the supervisor adds the run's measured usage to its session totals once, whether or not the run's result arrives. It writes a hidden Pi `usage` entry of kind `pi-subagents.run`, credited to the child's last reported model, with the task's description as its note. This is [run usage](../GLOSSARY.md#results), described in [ADR 0013](adr/0013-count-run-usage-at-run-end.md).

- A foreground run's entry precedes its tool result. A background or promoted run's entry precedes its background result.
- Tool results add no usage to totals. A run's final result details show its measured usage, and a promoted call's returned details show the usage measured up to its return.
- A task's live usage and a run's final usage include the run usage of the task's descendants and the child's cache warming. The supervisor does not count grandchild usage or cache warming that the child records after the supervisor's final statistics read. The child's file and the [`show` digest](commands.md#task-pages) can still include it.

Edge cases:

- A run adds no usage when the child reports no statistics or no model, or when its tokens and cost did not change.
- Graceful exit and reload cancel background runs with a final statistics read, so these runs add their measured usage to the outgoing session.
- A session change (new, resume, fork, or tree navigation) stops runs without a final statistics read, and so does the turn abort at exit for a foreground run. These runs add no usage, unless the run had already read its final statistics.
