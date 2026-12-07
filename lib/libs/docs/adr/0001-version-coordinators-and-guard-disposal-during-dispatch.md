# Version shared coordinators and guard disposal during dispatch

[@pi-mono/libs](../../README.md) · [Coordinator protocol](../../src/coordination/index.ts) · [Lifecycle phases](../../src/lifecycle/coordinator.ts)

Extensions can load separate copies of `@pi-mono/libs`. For input-chain, prompt-parts, lifecycle, and working-message, participants share coordinator state only with copies that use the same protocol version. This decision records when a coordinator's protocol version must change, and how lifecycle registrations stay inert once they are disposed during an emission.

## Problem

Copies of the library from different releases must never share incompatible state. Pi also snapshots handler lists when an emission starts, so unsubscribing does not stop the current dispatch from calling a handler, and another participant's revoke can dispose a registration while a `session_shutdown` emission is still running. Without these rules, participants would share state they disagree about, or disposed handlers would still run their cleanup.

## Decision

### Versions

- Increase `protocol.version` in the [input-chain](../../src/input-chain/index.ts), [prompt-parts](../../src/prompt-parts/index.ts), [lifecycle](../../src/lifecycle/index.ts), and [working-message](../../src/working-message/index.ts) modules whenever the shape or behaviour of that coordinator's shared object changes, because participants of different versions get separate coordinators and stop shared work rather than sharing incompatible state.

### Disposal during dispatch

- The `session_shutdown` handler in `joinLifecycle` rechecks `active()` after calling `coordinator.revoke` because another participant's revoke can dispose this registration, and a disposed registration must not run its cleanup.
- The `registration` helper in [lifecycle/index.ts](../../src/lifecycle/index.ts) guards every subscribed handler with an `active` flag that flips on disposal, because Pi snapshots handler lists when an emission starts and unsubscribing does not stop the current dispatch from calling a disposed handler.
