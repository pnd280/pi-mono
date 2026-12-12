# Scope collection to the announced session

[pi-tool-display](../../README.md)

## Context

Collection writes call facts through the runtime's `appendEntry`, which targets that runtime's session. Several runtimes can share a process, Pi can remount the terminal transcript while a run streams, and Pi's native shell callbacks receive no tool-call ID.

## Decision

- `DisplayCollectors` in `src/host/collection.ts` accepts only the session manager announced by this runtime's `session_start`, and `start` disposes collectors created for another manager.
- While `session.isStreaming` is true, `DisplayCollector.reconstruct` keeps the current `DisplaySession`, so a remount never invalidates in-flight observation.
- `observeNativeDefinition` in `src/observation/native.ts` builds fresh `BashOperations`, `OutputBuffer`, and tool definition inside each observed `execute`, so concurrent calls never share current-call state.

## Consequences

Collection belongs to the session, not the terminal binding. Until `session_start` arrives, collection accepts any session manager.
