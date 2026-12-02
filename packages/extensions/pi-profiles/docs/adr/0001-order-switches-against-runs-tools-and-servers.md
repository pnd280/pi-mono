# Order switches against runs, tool changes, and server registrations

[pi-profiles](../../README.md) · [Profiles internals](../internals.md)

A profile switch changes the model, the active tools, and the registered MCP servers, while Pi can start a run, end the session, or snapshot the tools for the next request at the same time. This decision fixes the order of those steps in the [adapter](../../src/index.ts) and the [presets module](../../src/presets.ts).

## Problem

A switch awaits Pi between its steps, so a run or a shutdown can begin before it finishes. Pi drops its pending tools for connecting MCP servers when a tool change turns off a restored tool, and it decides the tools of a request before `turn_start`. A step taken in the wrong order therefore loses tools, leaves a run on the previous profile, abandons a switch half done, or keeps a replaced server connected.

## Decision

### Switches, runs, and shutdown

- `lifecycle.onSessionShutdown` aborts the `session` controller synchronously in its revoke callback. When lifecycle participants can coordinate, this occurs before any of their shutdown cleanup functions are awaited. The abort prevents new switches and closes open menus. Cleanup awaits `switching` so that an in-progress switch can finish, including saving its selection if it succeeds.
- `switchTo` passes the `switching` promise to `prompt.hold`, so a run that starts while a switch is awaiting its model builds its system prompt only after the switch completes, using the profile's prompts and model.

### Tools and servers

- `apply` calls `selectServers` after `pi.setActiveTools(plan.tools)`, because a `setActiveTools` call that turns off a restored tool drops Pi's pending tools for MCP servers that are still connecting; registering servers first would let the tool change discard their tools.
- `planServers` leaves a server registered when its configuration serialises identically under `JSON.stringify`, matching Pi's own comparison, so it does not reconnect that server. Key order matters: Pi checks for an exact `toolExposure` match first, then uses the first matching wildcard pattern in key order.
- `planServers` places every removed or changed server in `unregister` before `register`, and the [adapter](../../src/index.ts) unregisters all of them first. Unregistering a changed server before re-registering it means that a failed registration does not leave the replaced server connected, while servers whose configurations did not change stay connected.
- `turn_end` runs `enforceTools` because Pi snapshots the tools for the next request before `turn_start`; a tool change made in `turn_start` would take effect only on the request after next, whereas a change in `turn_end` governs the immediately following request.
