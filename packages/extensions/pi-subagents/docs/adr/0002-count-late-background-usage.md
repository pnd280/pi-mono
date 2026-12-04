# Count late background usage with a session-manager patch

[pi-subagents](../../README.md) · [Usage accounting](../background-results.md#usage-accounting)

This decision is superseded by [ADR 0013](0013-count-run-usage-at-run-end.md), which writes one usage entry per run when it ends and removes the session-manager patch.

A background or promoted call returns before its child finishes, so its tool result carries only the usage until the return. The rest reached the supervisor only in the details of the result custom message, which Pi does not count in session totals. Nested supervisors read child totals through `get_session_stats`, so the loss also propagated up the chain.

Pi counts `usage` session entries in `getSessionStats()`, the footer, and the cost breakdown, keeps them out of model context, and hides them in chat unless their kind is `cache_warm`. At the time of this decision, Pi's extension API had no usage writer. This package therefore wrapped `SessionManager.prototype.appendCustomMessageEntry`. After Pi persisted a result message whose details carried `late_usage`, the wrapper called `appendUsage("pi-subagents.late", provider, model, usage)` on the same session manager.

- Every custom-message persistence path, including deferred, `nextTurn`, and settle-boundary messages, goes through this method, and each result is persisted once.
- Pi never persists a custom message between a tool call and its result, so the usage entry that follows it has the same safe position.
- A child supervisor writes its grandchild's late usage before its own run settles ([ADR 0001](0001-hold-run-for-background-results.md)), so its supervisor's usage difference includes it.
- While a run is active, its in-memory task record counts the same `late_usage` delta from the result's `message_end` event. Pi does not emit `entry_appended` for the wrapper's `appendUsage` call. The run's `end` entry then records the statistics difference, which includes the usage entry ([ADR 0003](0003-keep-task-history-in-child-sessions.md)).

## Considered options

| Option                                        | Assessment                                                                                                                                |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Append the entry through `ctx.sessionManager` | The extension context does not promise the full session manager, and the delivery path does not know when Pi persists a deferred message. |
| Add the late usage to a tool result           | The original call has already returned, and a new tool result would enter model context.                                                  |

## Consequences

- The patch was process-wide and guarded by a `Symbol.for` marker, so reloads and several extension instances did not count usage twice. It acted only on result messages with valid `late_usage`.
- The wrapper required both methods and their argument order, which the compatibility checklist and the usage-accounting tests checked before each Pi upgrade.
- Late usage was not counted if the result was never delivered, such as a cancellation suppressed after `subagent_abort` or a result pending at shutdown. Usage already returned by the tool remained counted.
- The patch was to be removed once Pi's extension API could write usage entries.
