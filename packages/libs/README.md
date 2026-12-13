# @pi-mono/libs

Shared extension code with side effects: files, processes, Pi hooks, and the terminal. Pure helpers belong in [utils](../utils/README.md). The [manifest exports](package.json) list the entry points.

## Pi coordination

- [`codemode-notice`](src/codemode-notice/index.ts): tell the model that `model-only` tools are unavailable inside codemode.
- [`input-chain`](src/input-chain/index.ts) and [`prompt-parts`](src/prompt-parts/index.ts): order input transforms and system-prompt additions across extensions by rank.
- [`lifecycle`](src/lifecycle/index.ts): shared run marks, shortcut claims, and shutdown across extensions.
- [`notices`](src/notices/index.ts): terminal-safe warnings as notifications, or on stderr without a UI.
- [`owned-hooks`](src/owned-hooks/index.ts): install and remove patches on Pi internals that check the patched source first.
- [`tool-schema`](src/tool-schema/index.ts): project Zod input schemas to TypeBox tool parameters that Pi and providers accept.
- [`working-message`](src/working-message/index.ts): combine extensions' working-message texts, with a temporary override. The top-level `workingMessage.order` setting orders them, and components it leaves out follow in ID order. The library registers `/working-message` once per Pi session, where the user reorders the components and saves the order to the global or trusted project settings.

## Files and processes

- [`settings-file`](src/settings-file/index.ts): load a validated settings section from global and trusted project settings, with a warning naming each file whose section is unreadable or invalid; resolve paths relative to a settings file; and update one field under a lock.
- [`file-rename`](src/file-rename/index.ts): rename with retries for Windows busy files.
- [`output-buffer`](src/output-buffer/index.ts): bounded retention of streamed process output.
- [`lazy-import`](src/lazy-import/index.ts), [`timed-confirmation`](src/timed-confirmation/index.ts), and [`worker-queue`](src/worker-queue/index.ts): a cached dynamic import, a press-twice confirmation window, and a serial worker queue.

## Terminal UI

- [`tui/open-browser`](src/tui/open-browser/index.ts): a searchable collection browser with sections, preview, and removal.
- [`tui/responsive-custom-ui`](src/tui/responsive-custom-ui/index.ts): a custom view that remounts between inline and overlay as the terminal resizes.
- [`tui/keybindings`](src/tui/keybindings/index.ts): validate shortcuts and pick keys that Pi can dispatch without overlap. A shortcut such as `ctrl++` needs the Kitty keyboard protocol or `modifyOtherKeys`, and a modified **F3** never reaches Pi, because its sequence `ESC [1;<modifier>R` looks like a cursor position report. `canonicalKeySchema` rejects a modified **Escape**, which Pi cannot dispatch. `keysOverlap` errs towards overlap, so that no hint advertises a key that also dispatches another action: **Escape** and **Ctrl+[** send the same legacy byte, and a symbol key overlaps a Shift binding of a digit or symbol with the same other modifiers, because Pi matches a Kitty event that reports `=` with the shifted alternate `+` against both `ctrl++` and `ctrl+shift+=`.
- [`tui/terminal-text`](src/tui/terminal-text/index.ts) and [`tui/text-budget`](src/tui/text-budget/index.ts): strip unsafe terminal controls, and clip and wrap styled text. `styledOutput` keeps only the SGR codes that Pi reconstructs on wrapped rows and slices.
- [`tui/components`](src/tui/components/): code highlight, hint footer, settings menu, text preview, and tree.
- [`tui/duration`](src/tui/duration/index.ts), [`tui/glyphs`](src/tui/glyphs/index.ts), and [`tui/token-count`](src/tui/token-count/index.ts): shared formats and glyphs.

## Test fixtures

[`validation/`](src/validation/) launches isolated offline Pi processes, SDK sessions, headless interactive hosts, scripted providers, and tool contexts for tests. Workspaces share only compiled code.
