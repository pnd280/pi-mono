# Order background results at delivery and session boundaries

[pi-subagents](../../README.md)

At some boundaries, Pi's events do not tell [delivery](../../src/delivery.ts) or the session binding when to act, and an idle wake or a returned call races with other runs.

## Problem

Ready results can stay queued after a manual compaction, an unrelated run can claim queued messages, a job result can reach a branch without the job, and a returned background call can lose its result.

## Decision

- `wakeIdle` queues every result after the first as `nextTurn` and then sends the first with `triggerTurn`, in one synchronous block, so no other run can claim them.
- `Delivery.handoff` polls with a timer while results are ready and Pi is busy, because no extension event follows a manual compaction once Pi is idle again.
- `Jobs` reads the branch through a callback and checks that it still contains the job before it saves an end entry or publishes a result, because an earlier extension's `session_tree` handler runs after the leaf moved and before this binding ends.
- `Run.returned` sets `callReturned` before it awaits the child's statistics, so a run that ends during the read still delivers its background result.
