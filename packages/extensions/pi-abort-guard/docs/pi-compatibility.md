# Pi compatibility for maintainers

[pi-abort-guard](../README.md)

> Last verified against Pi 1.10.0 with package checks, offline tests, a source review of the Pi 1.9.1 to 1.10.0 changes, and offline tmux runs in regular and fullscreen modes through the pi-todo fixture launcher without pi-editor-widgets: single **Escape** presses during a run, including a second one after the hint expired, **Escape** with an open autocomplete list, a double press during a run, and a double press when idle. Not covered: a physical terminal; the pi-editor-widgets composition at 1.10.0; **Escape** near the end of a run; the pi-profiles composition; the disposable input probes; the hint colour; live dialogs, including stacked dialogs over a running agent; live compactions, retries, and branch summaries.

## Checklist

[Extension](../src/index.ts):

- [ ] `CustomEditor.handleInput` still gives extension shortcuts and image-paste bindings priority over `app.interrupt`.
- [ ] `CustomEditor.handleInput` still sends interrupt presses to `onEscape` only when autocomplete is hidden.
- [ ] `setEditorComponent` still sets `onEscape` after the factory returns, on an editor with `actionHandlers` and no `onEscape`, to call the default editor's current handler.
- [ ] `setEditorComponent` still copies the action handlers, padding, and autocomplete settings.
- [ ] Pi's default editor still sets only `embedWorkingStatus` among the options that `setEditorComponent` does not copy.
- [ ] Pi still reads `embedWorkingStatus` from the editor instance only when it places a status indicator, after the factory returns, so that the extension can turn it off on an editor that another extension built.
- [ ] Session replacement and `/reload` still clear the editor factory before `session_start`.
- [ ] `ctx.isIdle()` is still `false` during agent runs, retries, compaction, and branch summaries.
- [ ] `agent_settled` still marks the end of a run and its automatic continuations.
- [ ] Manual compaction still emits `session_compact` or `session_compact_failed`, and successful tree navigation still emits `session_tree`, so pending confirmation can be cleared. A failed branch summary emits no terminal event.
- [ ] `agent_start`, `session_before_compact`, and `session_before_tree` still fire before each new run, compaction, and tree navigation, so confirmation from an operation without a terminal event is cleared.
- [ ] `keyText("app.interrupt")` still names the active interrupt keys.
- [ ] Retries, compactions, and branch summaries still show their own status indicators instead of the working message, as the [README](../README.md#usage) states.

[Host test](../validation/host.test.ts):

- [ ] The private `InteractiveMode.setupKeyHandlers` still sets the native interrupt handler on the default editor when the test calls it on the [interactive host fixture](../../../libs/docs/pi-compatibility.md#offline-fixtures) before binding.

## Limitations

- If Pi adds a setting that requires a double press to interrupt, remove this extension.
- In Pi 1.8.0 to 1.10.0, `/tree` reaches `session_before_tree` when the selected user or custom message is the current leaf, so the guard can clear a pending **Escape** confirmation. Pi emits `session_tree` only after successful navigation (`navigateTree` in `agent-session.js`).
- In Pi 1.5.1 to 1.10.0, Pi calls the replacement editor factory immediately, but shows that editor only after the last inline extension dialog closes. The replacement editor is guarded before it appears.
- In Pi 1.5.1 to 1.10.0, the docs recommend the injected `keyText()` over the imported one, because an extension's own copy of Pi does not see the configured keys. The hint imports `keyText()` outside a renderer, where no injected copy exists. Pi's extension loader maps that import to Pi's own copy, so the hint names the configured keys.

## Replacement opportunities

Keep both editor changes: Pi 1.10.0 has no public replacement for either that works on an editor another extension built.

| Change                                                               | Parity  | Public API needed                                                                                         |
| -------------------------------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------- |
| Replacing `handleInput` and `onEscape` on the editor instance        | None    | A cancellable interrupt event with a key-repeat flag, or a native setting that requires a double press    |
| Setting `embedWorkingStatus` on an editor that another factory built | Partial | A way for a wrapping factory or `setEditorComponent` to choose the working-status placement of any editor |

Pi 1.10.0 declares no interrupt event in `core/extensions/types.d.ts`. The `embedWorkingStatus` constructor option of `CustomEditor` covers only editors that this extension builds itself.
