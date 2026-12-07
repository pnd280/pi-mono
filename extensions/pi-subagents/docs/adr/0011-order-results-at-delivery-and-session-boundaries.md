# Order background results at delivery and session boundaries

[pi-subagents](../../README.md) · [Background results](../background-results.md)

[Delivery](../../src/delivery.ts) hands [background results](../../GLOSSARY.md#results) to Pi at the boundaries of [ADR 0001](0001-hold-run-for-background-results.md) and [ADR 0006](0006-deliver-background-results-at-turn-end.md). At some boundaries, Pi's events do not tell delivery or the [session binding](../../GLOSSARY.md#tasks-and-processes) when to act. The end of a manual compaction gives no event that delivery receives once Pi is idle again, so `Delivery.handoff` polls with a timer while results are ready and Pi is busy. A moved leaf does have an event, `session_tree`, but an earlier extension's handler for that event already sees the new leaf before this binding ends. An idle wake and a returned background call race with other runs and with the run's own end. These rules order eligible results and suppress job results when the selected ancestry no longer contains the job.

## Problem

Without the idle timer, ready results can remain queued after a manual compaction until another event drives delivery. Without the other ordering checks, an unrelated run can claim queued messages, a job result can reach a branch that does not contain the job, or a returned background call can lose its result.

## Decision

### Idle wake

- `wakeIdle` queues every ready result after the first with `deliverAs: "nextTurn"` and then sends the first result with `triggerTurn: true`, in the same synchronous block. Only that last call, which sends the first result, starts one prepared turn through `before_agent_start`, and Pi attaches the pending `nextTurn` messages after the first result. Queueing the others first, synchronously, prevents another run from claiming them.

### Manual compaction

- After a successful manual compaction, no extension event follows once Pi is idle again: Pi runs the `session_compact` handlers while `isCompacting` still reports it busy, and sends `compaction_end` only to session listeners. Pi does emit `session_compact_failed` after it clears the busy state when a manual compaction fails or is cancelled, but `Delivery` does not subscribe to it, so the timer covers both outcomes.

### Session changes

- `Jobs` takes a `branch` callback rather than a fixed entry array because the selected ancestry can move before the binding ends; extending [ADR 0005 consequences](0005-background-jobs.md#consequences), `Jobs.run` checks both `this.closed` and `hasJobStart(this.options.branch(), record.job_id)` before saving an end entry or publishing a result, so a job stops emitting entries and results (and shows as `cancelled`) even when another extension's earlier `session_tree` handler runs after the leaf moved and before this binding ends.

### Background call return

- `Run.returned` sets `callReturned` to `true` before awaiting `this.child.stats()`, so that `Run.end` always sees `callReturned` if the run finishes while statistics are read; otherwise a returned background call could lose its [background result](../../GLOSSARY.md#results).
