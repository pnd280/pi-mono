# [@pi-mono/libs](README.md) development

- Each extension gets its own copy of this library, because Pi loads every extension with the module cache off. Share state across extensions only through `rendezvous` in [coordination](src/coordination/index.ts).
- In `src/tui/`, render only through Pi's public component contract, never the renderer's render state or protected methods, and change the component tree only outside `render`: defer with `queueMicrotask`.
- [Implementation constraints](docs/testing.md#implementation-constraints): before editing validation workspaces.
- [Pi reliance](docs/testing.md#recheck-on-a-pi-upgrade): before editing a coordinator, `input-chain`, `prompt-parts`, `settings-file`, or `tui/responsive-custom-ui`, and on a Pi upgrade.
