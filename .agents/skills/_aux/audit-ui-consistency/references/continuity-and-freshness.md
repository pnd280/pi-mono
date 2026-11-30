# Continuity and freshness

[Return to the UI consistency audit](../SKILL.md).

Compare navigation state retention and data freshness.

## Checks

- Compare selection, query, scroll, focus, and draft retention across details, resize, view switches, reopening, reload, and session restoration.
- Preserve one logical view and workflow across responsive remounts.
- Distinguish deliberate resets, such as resize cancelling destructive confirmation, from accidental loss.
- Distinguish snapshots from live data and make refresh discoverable.
- Handle changed or missing selections predictably; keep actions bound to the intended item rather than silently retargeting them.
- Protect stale views and replacement sessions from asynchronous results.

## Evidence

Record transition sequences and before-and-after state for equivalent surfaces.
