# Hold the run for jobs that the model marks

[pi-subagents](../../README.md)

A job started with `hold_run: true` holds the run like a direct background task ([ADR 0001](0001-hold-run-for-background-results.md)). Other jobs do not.

## Problem

A server or watcher never exits, so holding the run for every job would keep a supervisor busy without end and a child would never return. Without any hold, children and print or JSON supervisors stopped their jobs at the final reply and lost the results.

## Decision

### The flag

- `hold_run` is optional and `false` by default. A wrong hold can hang a run, while a missing hold only loses or delays a result, and a default that depends on the mode is harder for the model to use.
- `hold_run` does not require a `timeout`: the model would have to guess a build's duration, and **Esc**, input, or an abort ends a wrong hold.
- Only the live job keeps the flag; entries and tool details do not, because jobs never survive a reload.

### The hold

- The registry removes a job and publishes its result in one synchronous step, so the wait cannot end between the two.
- Nothing holds the run while delivery is suspended for a pending session change. A session switch emits its pre-event, then aborts and waits for idle, and a wait in `agent_before_settle` has no abort signal, so the hold would deadlock the switch.
