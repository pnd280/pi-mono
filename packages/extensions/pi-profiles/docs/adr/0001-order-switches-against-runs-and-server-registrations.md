# Order switches against runs and server registrations

[pi-profiles](../../README.md)

## Context

A switch awaits Pi between its steps, so a run or a shutdown can begin before it finishes. A wrong order leaves a run on the previous profile, abandons a switch half done, or keeps a replaced server connected.

## Decision

- Shutdown aborts the session controller synchronously in its lifecycle revoke callback, before any participant's cleanup, so no new switch starts and open menus close. Cleanup then awaits the running switch, so a successful switch still saves its selection.
- A switch passes its promise to `prompt.hold`, and tree navigation and session switches await it, so a run builds its system prompt from the finished switch.
- Startup flags take precedence over a branch's saved state until the first run or the user's own switch or preset change: a tree navigation before then applies them again through a startup switch, which Pi awaits, instead of restoring the branch, because a caller that resumes a session with flags, such as pi-subagents, navigates before the first run, and restoring the branch there would silently run with the older point's profile and servers. The startup path sets `flagsPending` before it awaits its switch, and a user switch clears it inside `apply`, not after `switchTo` resolves, because a run or navigation that awaited the switch reads or clears the flag as soon as the switch settles.
- A server stays registered when its entry serialises identically under `JSON.stringify`, as Pi compares it; key order matters because Pi matches `toolExposure` patterns in key order.
- Every removed or changed server is unregistered before any server registers, so a failed registration never leaves a replaced server connected.

## Consequences

A run or session change can wait for a switch that waits for its model. Unchanged servers keep their connections across switches.
