# Count each run's usage once at run end

[pi-subagents](../../README.md) · [Usage accounting](../background-results.md#usage-accounting)

## Problem

A background or promoted call returns before its child finishes. The package counted the usage until the return through the tool result, and the rest when Pi persisted the background result, through a patch of the private `SessionManager.prototype.appendCustomMessageEntry`. Usage was therefore lost when the result was never delivered, such as a cancellation after `subagent_abort` or a result pending at shutdown, and the patch depended on a private method's argument order. This decision replaces that split with one Pi `usage` entry per run.

Pi 1.8.0 adds `pi.appendUsage()`. Its entries count in `getSessionStats()`, the footer, and the cost breakdown, stay out of model context, and are hidden in chat unless their kind is `cache_warm`. It writes when called, not when Pi persists a message, and throws once the extension's `pi` object is stale.

## Decision

### One usage entry per run

- When a run ends, the supervisor appends one `usage` entry of kind `pi-subagents.run` with the difference between the child's statistics at the start and end of the run, with the task's description as its note. Spend is credited to the child's billing identity: the provider and the response model, or else the requested model, of its latest assistant message, tracked through shutdown cleanup. Spend is then counted once, whether the result is returned, delivered, suppressed, or pending.
- A foreground run writes the entry before its tool result, so the entry has the position that any extension entry has during a tool call.
- Tool results carry no `usage`. Pi counts tool-result usage in totals but lists it under tools and summaries in `/session`, and counting it as well would count the run twice. A run's final result details still show its usage, and a promoted call's returned details show the usage measured up to its return.
- A run without both statistics snapshots, without a model, or with no tokens and no cost, writes no entry.

### Write usage during shutdown cleanup

- Starts, `end` entries, and result delivery stop at the shutdown revoke ([shutdown](../shutdown.md)), but usage entries are still written while the [session binding](../../GLOSSARY.md#tasks-and-processes) stops its runs. A missing `end` is recovered as a cancelled run, whereas spent money cannot be reconstructed.
- Pi keeps `pi` active during the awaited `session_shutdown` handlers, and the binding's cleanup waits for every run to end, so no usage write reaches a stale API.

### Count nested usage from child usage entries

- A child supervisor writes its grandchild's run entry when the grandchild's run ends, before the child's run settles ([ADR 0001](0001-hold-run-for-background-results.md)). Its supervisor's statistics difference therefore includes it.
- While a run is active, its in-memory task record adds the usage of each `usage` entry that the child reports through `entry_appended`, including Pi's `cache_warm` entries. Pi emits `entry_appended` for `pi.appendUsage()`, and RPC mode forwards it. The run's `end` entry then records the statistics difference ([ADR 0003](0003-keep-task-history-in-child-sessions.md)), which replaces the live total.

## Considered options

- Keeping the session-manager patch was rejected. It depends on a private method, and it still loses the usage of results that are never delivered. Writing through `ctx.sessionManager` instead is not possible either, because the extension context promises only a read-only session manager.
- Appending late usage when the result is sent was rejected. It counts usage before delivery, and the `pi` object that sent a result can be stale when Pi delivers the result after a reload.
- Appending late usage when the result is persisted is not possible without the patch. During a run, the extension `message_end` event fires before Pi persists the message, and the idle and deferred custom-message paths fire none.
- Keeping tool-result usage until the call returns was rejected. It splits one run's usage across two places, and the rest still needs a later write. Sending the rest in a second tool result after the call has returned would put new content in model context.

## Consequences

- Usage that the child records after the supervisor's final statistics read, and runs that end without that read, add nothing to supervisor totals; see [usage accounting](../background-results.md#usage-accounting).
