# Compose with Pi's private hooks and their other owners

[pi-tool-display](../../README.md) · [Pi compatibility](../pi-compatibility.md)

The host replaces private Pi methods that other extensions, later reloads, and Pi itself also wrap or call. This decision records how those hooks keep errors and event delivery correct while they share the methods, and how row hooks tear down safely when other wrappers outlive them or Pi releases a row during its own callback. The [Pi compatibility](../pi-compatibility.md) checklist owns the fingerprints that gate each hook.

## Problem

No public Pi API replaces these hooks. Another owner can wrap the same method before or after this extension and retain a wrapper after disposal. Pi delivers an event to its own handler and to public listeners in no fixed order, and Pi's original `setExpanded` can trigger a release of the current binding. Without explicit rules, the extension would mask the errors of Pi or another extension, miss events, route clicks against an old layout, or leave a released row out of cleanup.

## Decision

### Lookups and events

The host hooks in [install.ts](../../src/host/install.ts) keep the behaviour of Pi and earlier wrappers intact.

- The `getRegisteredToolDefinition` hook in [install.ts](../../src/host/install.ts) calls `previousLookup` once outside the `try` block, so failures from Pi or a predecessor propagate unchanged while errors in this extension's own adaptation fall back to the original definition.
- The `handleEvent` hook forwards every event to `binding.collector.event` even though the collector's public `session.subscribe` listener may already have run, because delivery order between the two is not fixed and the collector deduplicates each event object with a `WeakSet`.

### Row hook teardown and reentrant release

Row hooks in [rows.ts](../../src/host/rows.ts) and [row-layout.ts](../../src/host/row-layout.ts) stay safe when other wrappers outlive them and when Pi releases a row from inside its own callback.

- The disposer returned by `bindRowChrome` clears its click `targets` and cached summary before restoring the hooks, so a `handleMouse` wrapper that another wrapper retains after cleanup finds no target and never routes a click against the old layout.
- `RowBinding.bindRow` records the row's `release` callback in `this.disposers` before calling Pi's original `setExpanded`, because Pi's callback can trigger a release of the current binding and the row must already be registered for cleanup.
