# Interactive host fixture

[Offline validation](../../../README.md#offline-validation)

Import `hostFixture` from `@pi-mono/libs/validation/interactive-host` in Vite+ tests that need installed Pi command registration, custom UI mounting, native registries, or renderer switching. Consumer scenarios and assertions stay with the feature they test.

## Behaviour

Creates an offline `AgentSession`, wraps it in a real `AgentSessionRuntime`, and builds Pi's real interactive containers, renderer, input dock, and UI proxy against a no-op 80×24 terminal. It loads only supplied extension factories, not workspace extensions.

`headlessTerminal()` returns a new no-op 80×24 `Terminal` on each call. Pass one to a Pi renderer, such as `new TuiAltScreen(headlessTerminal())`, when a test needs a real renderer without a host, and call the renderer's `stop()` so that its render requests do not schedule frames.

Mutable settings and model-runtime files live in a system temporary directory. Until `dispose()`, the process environment keeps only `PATH`, `SystemRoot`, and the terminal, locale, and temporary-directory variables, and `HOME` points to a private directory, so provider credentials from the user's environment or home files cannot authenticate. The fixture disables model-network access and user resource discovery; it does not send model requests. Setup rejects when an extension factory fails, and `bind()` rejects when an extension handler reports an error during binding. If setup fails, it releases the acquired host and session resources, removes the temporary directory, and restores the environment before it rejects.

## Usage

```ts
import { hostFixture } from "@pi-mono/libs/validation/interactive-host";
import { it } from "vite-plus/test";

import notesExtension from "../src/index.ts";

it("mounts the notes footer", async () => {
  const fixture = await hostFixture([notesExtension], "fullscreen");

  try {
    await fixture.bind();
    // Assert against fixture.host, fixture.ui, fixture.session, or fixture.terminal.
  } finally {
    await fixture.dispose();
  }
});
```

## Caller responsibilities

Pass extension factories and optionally `"regular"` or `"fullscreen"`. Create feature-specific settings under the returned `directory` and `agentDir`, then call `bind()` to emit session startup against the real UI. `host`, `ui`, `session`, and `terminal` expose the installed boundary for consumer assertions.

Always close custom UI and await `dispose()` in `finally`. Like Pi's quit, `dispose()` aborts an active run and waits for it to settle before it emits `session_shutdown`. When a cleanup step throws, such as a widget or footer disposer, `dispose()` still runs every other step, including host and session release, directory removal, and environment restoration, and then throws an `AggregateError`.

Do not run fixtures concurrently in the same test context, because environment stubs and Pi's theme are process-local.

## Terminal input tests

Use `inputHostFixture("fullscreen")` for focused-input and custom-view lifetime tests. It adds an offline faux provider, binds the session, focuses the editor as Pi's startup does, starts the real renderer, and registers teardown with Vite+. The default mode is `"fullscreen"`; pass `"regular"` to test regular-mode mounting.

Send terminal bytes with `send(data)` and force a render with `render()`. The returned `presentation`, `editor`, `dock`, and `transcript` expose the active host components for assertions. The fixture supplies a 100-line transcript so paging has an observable target. Always close custom views in `finally`; fixture teardown releases the host after the test.

## Validation

The fixture relies on installed Pi's private containers, `mountInteractiveTui`, `createExtensionUIContext`, `createChatViewport`, and `setupAutocompleteProvider`, which `bind()` runs after session binding as Pi's startup does. The [compatibility checklist](../../../docs/pi-compatibility.md#offline-fixtures) tracks those contracts on Pi upgrades. A no-op terminal does not establish physical keyboard, mouse, or colour behaviour.
