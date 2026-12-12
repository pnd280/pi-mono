# Compose with Pi's private hooks and their other owners

[pi-tool-display](../../README.md)

## Context

No public Pi API replaces the private methods that the host hooks. Other extensions, later reloads, and Pi itself also wrap or call them, in no fixed order, and may keep a wrapper after this extension is disposed. Pi's own `setExpanded` can release the row that is being bound.

## Decision

- The `getRegisteredToolDefinition` hook in `src/host/install.ts` calls `previousLookup` outside its `try` block, so errors from Pi or a predecessor propagate unchanged and only this extension's own adaptation falls back to the original definition.
- The `handleEvent` hook forwards every event to the collector even when the public `session.subscribe` listener already delivered it; the collector deduplicates event objects with a `WeakSet`.
- The disposer from `bindRowChrome` in `src/host/row-layout.ts` clears its click targets and cached summary before restoring hooks, so a retained `handleMouse` wrapper never routes a click against an old layout.
- `RowBinding.bindRow` in `src/host/rows.ts` registers the row's release callback before calling Pi's `setExpanded`.

## Consequences

The extension never masks another owner's errors and never misses an event, at the cost of handling some events twice and keeping these orderings when the hooks change.
