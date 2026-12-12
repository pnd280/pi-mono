# Count each run's usage once at run end

[pi-subagents](../../README.md)

When a run ends, the supervisor appends one Pi `usage` entry of kind `pi-subagents.run` with the run's statistics difference, credited to the child's latest model, whether its result is returned, delivered, suppressed, or pending.

## Problem

A background or promoted call returns before its child finishes. Counting usage through the tool result and then the delivered result lost the usage of results that were never delivered, such as cancelled tasks or results pending at shutdown.

## Decision

- Tool results carry no usage, because Pi would count it as well and count the run twice.
- A foreground run writes its entry before its tool result.
- Usage entries are still written during shutdown cleanup, after the revoke stops other writes: a missing `end` recovers as a cancelled run, but spent money cannot be reconstructed. Pi keeps `pi` active during the awaited `session_shutdown` handlers.
- Appending when a result is sent was rejected, because the `pi` that sent it can be stale when Pi delivers it after a reload.
- A child writes its grandchild's entry before its own run settles, so the child's statistics difference includes nested usage. Live totals add the child's `usage` entries from `entry_appended`, and the `end` entry replaces them.
