# Version shared coordinators and guard disposal during dispatch

[@pi-mono/libs](../../README.md) · [Coordinator rendezvous](../../src/coordination/index.ts) · [Lifecycle phases](../../src/lifecycle/coordinator.ts)

The input-chain, prompt-parts, lifecycle, and working-message coordinators are shared by every extension of one Pi runtime. This decision records where they meet, when a protocol version changes, and how lifecycle registrations stay inert once they are disposed during an emission.

## Problem

Pi imports each extension through its own jiti instance with the module cache off, so every extension evaluates its own copy of `@pi-mono/libs`, even when all of them resolve the same files. Module state cannot hold a shared coordinator; the runtime's event bus is the only object the extensions share. Versions can still differ when a user loads pi-mono from two sources, such as an installed release and a `-e` checkout.

Pi also snapshots handler lists when an emission starts, so unsubscribing does not stop the current dispatch from calling a handler, and another participant's revoke can dispose a registration while a `session_shutdown` emission is still running.

## Decision

### Rendezvous and versions

- The first participant installs the coordinator and answers requests on the event-bus channel `pi-mono:coordinator:<name>@<version>`; later participants take the answer, because the bus is the only object shared across extension module copies.
- Increase `protocol.version` in the [input-chain](../../src/input-chain/index.ts), [prompt-parts](../../src/prompt-parts/index.ts), [lifecycle](../../src/lifecycle/index.ts), and [working-message](../../src/working-message/index.ts) modules whenever that coordinator's shared object changes, because each version then runs its own coordinator instead of sharing state it disagrees about. Two versions apply their input chains and prompt parts one after the other, Pi reports their conflicting shortcuts, the last working-message write wins, and each version registers its own `/working-message` command, which Pi numbers.
- A coordinator lives exactly as long as its runtime and is never reused by a later session, because Pi gives `/new`, `/resume`, and `/fork` a new event bus and removes the old runtime's bus listeners at `/reload`, so the next session always installs a fresh one.

### Disposal during dispatch

- The `session_shutdown` handler in `joinLifecycle` rechecks `active()` after calling `coordinator.revoke` because another participant's revoke can dispose this registration, and a disposed registration must not run its cleanup.
- The `registration` helper in [lifecycle/index.ts](../../src/lifecycle/index.ts) guards every subscribed handler with an `active` flag that flips on disposal, because Pi snapshots handler lists when an emission starts and unsubscribing does not stop the current dispatch from calling a disposed handler.
