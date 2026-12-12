# Scope collection to the announced session

[pi-tool-display](../../README.md) · [Recorded data and replay](../recording.md) · [Native tool observation](../../src/host/native-tools/README.md)

Collection belongs to the session, not the terminal binding. This decision records which session a runtime collects for, how collection survives a terminal remount, and how native shell observation keeps the state of concurrent calls apart.

## Problem

Collection saves call facts through the runtime's `appendEntry` callback, which writes to that runtime's session. Several runtimes can share one process, and Pi can remount the terminal transcript while a run streams. Pi's native shell definitions also call their operation callbacks without a tool-call ID. Collecting for the wrong session would write entries into another runtime's history, replacing the session model mid-run would lose in-flight observation, and shared per-call state would mix concurrent calls.

## Decision

### Session ownership

- [Host limitations](../pi-compatibility.md#limitations) tie `DisplayCollectors.manager` in [collection.ts](../../src/host/collection.ts) to the session manager announced by this runtime's `session_start`, and `DisplayCollectors.start` then disposes any collector created earlier for another session manager, because the `appendEntry` callback writes to this runtime's session: collection must reject every other manager, and an earlier collector could belong to another runtime's session.
- While `session.isStreaming` is true, `DisplayCollector.reconstruct` returns the current `DisplaySession` with its call state so a terminal remount never invalidates in-flight native observation sinks or loses the current run.

### Per-call native observation

- `observeNativeDefinition` in [native.ts](../../src/observation/native.ts) builds fresh `BashOperations`, a fresh `OutputBuffer`, and a fresh Pi tool definition inside each `execute` invocation that `begin` gives an observation sink, because Pi's `exec` and `onData` callbacks receive no tool-call ID and must never share mutable current-call state across concurrent calls.
