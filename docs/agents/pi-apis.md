# Pi API contracts

[Workspace development](../development.md)

Implement Pi changes in workspace extensions, through public APIs first; a runtime monkey-patch may work around an API limit. Never suggest or edit Pi core or upstream package files, including installed dependencies.

Find installed documentation and examples in [Pi API references](pi-docs.md).

## Private-method gates

In shipped code, gate each patch of, or call to, a private Pi method with a SHA-256 [host fingerprint](../../.agents/skills/pi-update/references/compatibility-checks.md#host-fingerprints). Follow that section when you add, move, or remove one. Test fixtures need no gate, because a changed private method there fails a test, not a user's session. Record any other reliance on private Pi behaviour, which no fingerprint, test, or type check covers, under `## Recheck on a Pi upgrade` in the package's `docs/testing.md`, and point to that section from the package's `AGENTS.md`.

## Custom types

Namespace persisted custom entry and custom message `customType` identifiers as `<extension-package>.<entry-name>`, for example `pi-agent-summary.summary`. Define each identifier in its owning module and reuse it for writes, reads, and renderer registration. These identifiers are distinct from Pi-generated session record `id` values.

## Notices

Report a warning or error that the user didn't request, from startup, settings loading, host compatibility, or background work, with `notice` from [`@pi-mono/libs/notices`](../../packages/libs/src/notices/index.ts), because `ctx.ui.notify` does nothing in print and JSON modes and `notice` writes to stderr there. Start the message with the package name and a colon, for example `pi-model-prompt: rules[0] skipped: …`, because Pi shows notices without a source. A reply to the user's own command or an open view uses `ctx.ui.notify` and needs no prefix.

## Shared coordinators

Register shortcuts, input handlers, and working messages only through `@pi-mono/libs/lifecycle`, `@pi-mono/libs/input-chain`, and `@pi-mono/libs/working-message`, never `pi.registerShortcut()`, `pi.on("input")`, or `ctx.ui.setWorkingMessage()`: the coordinators order and combine them across extensions.

## Editor component

An extension that sets the editor builds on the factory that `ctx.ui.getEditorComponent()` returns and patches only the members it needs, so that other extensions' editor changes survive in either load order.
