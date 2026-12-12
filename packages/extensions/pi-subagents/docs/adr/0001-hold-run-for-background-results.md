# Hold the supervisor's run until the first background result

[pi-subagents](../../README.md)

Background results reach the supervisor inside the run that is still prepared, in all modes and at all depths.

## Problem

A supervisor that went idle could receive a result only through an idle `sendMessage` with `triggerTurn`, which starts a new run. A child or a print or JSON supervisor would have ended before its background tasks finished.

## Decision

- The `agent_end` handler waits after a `stop` or `toolUse` reply until a direct background task or held job finishes, input arrives, the run is aborted, or nothing holds the run. Only `agent_end` and `turn_end` have a live `ctx.signal`, so only they can end the wait on **Esc**; `turn_end` fires after every turn.
- Pi has no event for queued input, so the wait polls `ctx.hasPendingMessages()` every 250 ms.
- Results still pending after the wait are sent in `agent_before_settle` with `triggerTurn: false` and `continue: true`, so Pi flushes them before continuation.
- Children and print or JSON supervisors also wait in `agent_before_settle` after a final error or `length` stop that Pi does not recover, because they would otherwise exit without the results.
- After an abort, delivery keeps results for the idle wake at `agent_settled`, so N tasks can cause N later model requests.
- `subagent_abort` drops the task's `cancelled` result, because the model already has the confirmation.
