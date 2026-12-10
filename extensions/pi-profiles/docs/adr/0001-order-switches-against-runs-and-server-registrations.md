# Order switches against runs and server registrations

[pi-profiles](../../README.md) · [Profiles internals](../internals.md)

A profile switch changes the model and the registered MCP servers, while Pi can start a run or end the session at the same time. This decision fixes the order of those steps in the [adapter](../../src/index.ts) and the [presets module](../../src/presets.ts).

## Problem

A switch awaits Pi between its steps, so a run or a shutdown can begin before it finishes. A step taken in the wrong order therefore leaves a run on the previous profile, abandons a switch half done, or keeps a replaced server connected.

## Decision

### Switches, runs, and shutdown

- `lifecycle.onSessionShutdown` aborts the `session` controller synchronously in its revoke callback. When lifecycle participants can coordinate, this occurs before any of their shutdown cleanup functions are awaited. The abort prevents new switches and closes open menus. Cleanup awaits `switching` so that an in-progress switch can finish, including saving its selection if it succeeds.
- `switchTo` passes the `switching` promise to `prompt.hold`, so a run that starts while a switch is awaiting its model builds its system prompt only after the switch completes, using the profile's prompts and model.

### Servers

- `planServers` leaves a server registered when its configuration serialises identically under `JSON.stringify`, matching Pi's own comparison, so it does not reconnect that server. Key order matters: Pi checks for an exact `toolExposure` match first, then uses the first matching wildcard pattern in key order.
- `planServers` places every removed or changed server in `unregister` before `register`, and the [adapter](../../src/index.ts) unregisters all of them first. Unregistering a changed server before re-registering it means that a failed registration does not leave the replaced server connected, while servers whose configurations did not change stay connected.
