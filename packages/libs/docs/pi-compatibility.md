# Pi compatibility for maintainers

[@pi-mono/libs](../README.md)

> Last verified against Pi 1.10.0 with a source review of the Pi 1.9.1 to 1.10.0 changes; the package checks and test suite, including the browser paste render test; the offline suites of the extensions that use the interactive host, process, prompt-part, input-chain, and codemode-notice helpers; the host fingerprint check; an offline codemode probe through the installed CLI; and an unseeded fullscreen launch of the pi-todo terminal fixture in a pseudo-terminal. Not covered: the probe of Pi's argument validation against a projected tool schema, which last ran on Pi 1.5.1; the randomised comparison of text preview layout with `wrapTextWithAnsi`, which last ran on Pi 1.5.0; live-provider schema acceptance; live MCP servers as pending namespaces; platform-specific checks; a resumed session with tool modifiers and [native observation](../../extensions/pi-tool-display/GLOSSARY.md#interpretation); the shutdown after a lost terminal; and every terminal check except the unseeded fullscreen start and first prompt, among them regular-mode frame reuse with images and the hardware cursor, the fullscreen remount of the prompt manager browser, a renderer change under an open view, a pending overlay focus restore, transcript paging and search keys under an open view, stacked extension dialogs over an inline custom view, an open overlay view at `/reload`, modified function keys, literal-plus shortcuts, and the browser search cursor with `showHardwareCursor`.

## Upgrade procedure

Run the prompt manager's [presentation scenarios](../../extensions/pi-prompt-manager/docs/validation.md#presentation-preview-or-responsive-mounting) and tool display's [host interaction checks](../../extensions/pi-tool-display/docs/validation.md#host-interaction-checks).

## Checklist

Check both API and installed-CLI consumers wherever a library depends on Pi's host implementation.

### Tool schemas

- [ ] Pi accepts the TypeBox parameters that [`toToolSchema`](../src/tool-schema/index.ts) projects from Zod input.
- [ ] Hidden metadata stays excluded after TypeBox composition.
- [ ] The projected parameters contain no integer bounds.
- [ ] Pi validates tool arguments against the projected parameters.
- [ ] Supported providers accept the documented profile.

### TUI

- [ ] The pi-tui public exports that the [shared TUI](../src/tui/) imports still exist.
- [ ] Shared TUI layout, keybindings, images, and invalidation render as the presentation scenarios expect in the current Pi host.
- [ ] Responsive remounts keep the logical view.
- [ ] Closing an inline custom component removes only its own dialog, then shows the previous dialog or the editor and focuses it.
- [ ] An inline custom mount that closes before Pi shows it changes no focus.
- [ ] Disposal runs only on final closure.
- [ ] A UI reset at `/reload` or session replacement calls `dispose()` on every open custom component, inline or overlay.
- [ ] Pi's dispatcher still cannot dispatch the [rejected shortcuts](../src/tui/keybindings/index.ts), and it still matches a symbol binding against the Shift press that types the symbol.
- [ ] [Fullscreen routing](../src/tui/responsive-custom-ui/index.ts) still finds the [renderer contract](tui-fullscreen-input.md#renderer-contract) it depends on.
- [ ] Deferred installation puts the adapter's dispatcher first in `inputListeners`, before Pi's transcript listener, and the dispatcher then receives input first.
- [ ] When the renderer changes, the adapter finds the new `inputListeners` Set and moves its dispatcher there.
- [ ] While Pi has a pending overlay focus restore, the adapter does not take input from the overlay.
- [ ] Teardown removes only the adapter's dispatcher, and unrelated listeners stay in `inputListeners`.
- [ ] Unsupported routing is reported once per opening, without closing the view.

The shared TUI renders only through the public component contract: it does not read the regular renderer's captured render state or override its protected line-preparation methods. The fullscreen renderer that the adapter routes for, `tui-alt-screen.js`, is identical to Pi 1.9.1, and the `getVisibleOverlayFocusRestore` fingerprints still match.

### Codemode notice

- [ ] Codemode scripts cannot call a tool with `model-only` exposure, by its exact name or in other casing, and not through a pending namespace.
- [ ] The `codemode` tool's description tells the model that scripts can call the tools it is offered, and names no exception for `model-only` tools.
- [ ] A tool's `prepareLoadout` can replace its own description when `codemode` is declared, and the `codemode` tool's `prepareLoadout` does not replace the description of a `model-only` tool.

The [codemode notice](../src/codemode-notice/index.ts) tells the model that a `model-only` tool, such as `compact`, `todo`, or a pi-subagents tool, is not available inside codemode. It corrects the `codemode` description, which otherwise lets the model call these tools from a script, where the call fails. If scripts can call `model-only` tools, the notice is wrong. If the `codemode` description excludes them itself, the notice repeats it. Remove the notice in either case.

The notice depends only on whether the loadout declares `codemode`. It does not read `reachesTools`, pending namespaces, or the `codemode` prompt section. In Pi 1.10.0, the `codemode` tool's `reachesTools` returns `[]`, because a script waits for pending namespaces itself.

### Coordinators

- [ ] Event-bus listeners run synchronously during `pi.events.emit`, as the [coordinator protocol](../src/coordination/index.ts) requires.
- [ ] A failed factory loses its load-time bus subscriptions, and its `pi.events.emit` throws.
- [ ] A replaced or reloaded runtime removes its subscriptions, and its `pi.events.emit` throws.
- [ ] The project-trust pass can run a factory and then leave its extension out without discarding it. Its bus subscriptions stay, and Pi runs none of its handlers.
- [ ] Each emission creates one context and passes it to every handler of that emission.
- [ ] `input` and `before_agent_start` build a new event object for each handler.
- [ ] `session_shutdown` and `agent_start` build one new event object for each emission.
- [ ] Every bind emits the session's stored `session_start` event once, including an RPC bind of a replaced session.
- [ ] Every bind and `/reload` emits `resources_discover` after all `session_start` handlers, when any extension has a `resources_discover` handler.
- [ ] `input` and `before_agent_start` keep the chain and error semantics that [input-chain](../src/input-chain/index.ts) and [prompt-parts](../src/prompt-parts/index.ts) copy.
- [ ] `before_agent_start`, for both user and custom-message runs, exposes a writable `systemPromptOptions.appendSystemPrompt` that holds Pi's append text and earlier extensions' changes.
- [ ] Pi builds new `systemPromptOptions` for each run from its loaded append text and the model of that run.
- [ ] A `systemPrompt` result still makes Pi ignore `appendSystemPrompt`.
- [ ] Interactive mode sets up extension shortcuts and commands after `resources_discover`.
- [ ] `ctx.hasUI` is `false` in print and JSON modes, where `ctx.ui.notify()` does nothing, and `true` in TUI and RPC modes, as [notices](../src/notices/index.ts) and the coordinators' reports assume.

The late shortcut and command setup lets [lifecycle claims](../src/lifecycle/coordinator.ts) and the working-message command registered before it work. If Pi reused `systemPromptOptions` across runs, the additions would build up.

### Working message

- [ ] Among live participants and participants that can still become live, the one with the lowest `ownerRank` registers `/working-message`, with the tie-breaks and the left-out-factory case in the [command owner rules](../src/working-message/index.ts).
- [ ] Stale or disposed handles cannot change a replacement's text.
- [ ] When no live component or override has text, Pi's default working message returns.
- [ ] Trusted project ordering overrides global ordering.
- [ ] Ordering saves lock the settings file and keep unrelated fields.

### Offline fixtures

- [ ] [Offline fixtures](../src/validation/) match the real provider message and stream contracts.
- [ ] Offline fixtures isolate authentication.
- [ ] The [process fixture](../src/validation/pi-process/index.ts) launches the executable in the installed Pi package's `bin.pi`.
- [ ] Pi accepts the flags that offline launches pass, including `--offline`, `--approve`, and the terminal launcher's `--tui-mode regular` and `--tui-mode fullscreen`.
- [ ] The [interactive host fixture](../src/validation/interactive-host/index.ts) still finds the private containers, UI-context creation, renderer mounting, autocomplete setup, and `createChatViewport` it relies on.
- [ ] Pi focuses `editor` at startup before the renderer starts, as `inputHostFixture` does. Custom-UI tests depend on this focus.
- [ ] The first fullscreen launch of a fixture in a fresh agent directory, with only the fixture's own settings, starts at the editor and takes scripted input.

Pi 1.10.0 does not play the Radius intro at the first fullscreen start, so [`writeFixtureSettings`](../src/validation/pi-process/index.ts) writes only the caller's settings.

## Limitations

These host behaviours apply from Pi 1.5.2 through 1.10.0, confirmed for 1.10.0 by a source review:

- Pi validates tool arguments with `@earendil-works/pi-schema` after it coerces them. It converts strings to numbers, wraps a single value in an array, and drops `null` in an optional property that rejects `null`. Validation messages name the field, as in `- path: missing`. Projected schemas keep working, and a nullable optional field keeps an explicit `null`.
- Pi calls the replacement editor factory immediately, but shows that editor only after the last inline extension dialog closes. `ctx.ui.custom()` accepts a `blocked` option for the waiting status, for inline components and for overlays. The [responsive custom UI](../src/tui/responsive-custom-ui/index.ts) does not pass it.
- Text wrapping closes strikethrough before padding and keeps style-closing codes on the preceding row when it discards whitespace. Active styling still continues on the next row.
- A responsive view at 18 rows mounts inline, moves to an overlay, and closes the inline mount in a microtask, so the overlay saves and restores the focus that existed before.
- A UI reset at `/reload` or session replacement does not settle the `ctx.ui.custom()` promise of a component that it disposes. The responsive custom UI calls `done()` from that `dispose()`, so its view closes in either presentation.
- On quit, Pi aborts an active run and waits for it to settle before it emits `session_shutdown`, as it does on session replacement. The run's `agent_settled` handlers, which receive `aborted: true`, therefore run before the [shutdown revoke](../src/lifecycle/coordinator.ts).

Pi 1.8.0 introduced these host behaviours, which still apply in Pi 1.10.0:

- `Input.setValue()` records an undo step when the value changes and puts the cursor at the end. The browser [searches with whitespace-collapsed box text](tui-browser.md#searches-and-pending-actions). When an edit, in practice a paste, brings in escape or control content, the browser writes the text without it back through `setValue()`, so the cursor moves to the end of the query, and undo from that point restores the unstripped text, which the browser strips again: undo cannot step back past it. If a paste ends with an incomplete escape, sanitising the full value can also remove existing characters to the right of the paste. The browser also calls `setValue()` when the controller's query differs from the normalised box text, as for an `initialQuery` or a section switch, so typing after a prefilled `initialQuery` continues after it.
- When Pi detects terminal loss without `SIGHUP`, it starts session cleanup without writing to the terminal and exits with code 129 when cleanup finishes or 5 seconds elapse. The deadline can expire before `session_shutdown` runs. This comes from a source review of `handleTerminalLost` in interactive mode; no terminal check has confirmed it.

In Pi 1.10.0, regular mode can reuse a prepared row when the same row was above the bottom viewport in both frames and its raw text is unchanged. An overlay that hides a Kitty image can narrow the range of such rows, and a change of the hardware-cursor setting prevents reuse on the next frame.

These private dependencies could be replaced by public Pi APIs. None exists as of Pi 1.10.0, except the partial counterpart for fullscreen routing below.

- Replace private fullscreen routing when a public API offers input priority scoped to focus. It must run after Pi resolves overlay focus and before transcript and other extension listeners, and it must cover transcript search, key release, remounts, and disposal. Pi 1.9.1 and 1.10.0 have the `capturesViewportInput` component property: while a component with it has focus, the fullscreen renderer passes its `tui.altScreen.*` scrolling and prompt keys to that component. It does not pass the `tui.altScreen.search` keys, and other extensions' input listeners still receive input before the component, so it does not yet replace the `inputListeners` mutation. Check todo and prompt-manager paging through the installed CLI, and confirm that working-message menus in todo and agent-summary still receive their remapped keys before transcript paging.
- Replace the [hook provenance](../src/owned-hooks/index.ts) helper when Pi offers composable interception for each hooked host seam that keeps predecessor order and disposal.
- Replace the private seams of the [interactive host fixture](../src/validation/interactive-host/index.ts), including its `fullscreenLayoutRoot` assignment, when Pi offers a headless interactive host with an injected terminal, explicit bind, remount, reset, and disposal, and observable viewport state. Pi 1.10.0's public interactive mode needs a run loop for these.
- Replace the [tool-context fixture's](../src/validation/tool-context/index.ts) `getThinkingLevel` override when a tool-context or runtime factory accepts a thinking level without a full session.
- Revisit public contribution APIs for working-message [overwrites by non-participants](../src/working-message/index.ts).
- Adopt public TUI components that can replace a local implementation without losing controlled state or cancellation.
- Adopt an `Input` API that lets the browser strip pasted escapes and controls while preserving cursor position and preventing undo from restoring the stripped bytes.
