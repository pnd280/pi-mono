# Pi compatibility for maintainers

[pi-abort-guard](../README.md)

> Last verified against Pi 1.9.0 with package checks, offline tests, and a source review of the Pi 1.8.0 to 1.9.0 changes. Not covered: the offline tmux run in fullscreen mode, with pi-editor-widgets and the pi-todo fixture, which last ran on Pi 1.7.0 and covered single and double **Escape** presses during a run, **Escape** with an open autocomplete list, and a double press when idle; a physical terminal; regular mode; **Escape** near the end of a run; the pi-profiles composition; the disposable input probes; live dialogs, including stacked dialogs over a running agent; live compactions, retries, and branch summaries.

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

## Limitations

- If Pi adds a setting that requires a double press to interrupt, remove this extension.
- In Pi 1.8.0 and 1.9.0, `/tree` reaches `session_before_tree` when the selected user or custom message is the current leaf, so the guard can clear a pending **Escape** confirmation. Pi emits `session_tree` only after successful navigation (`navigateTree` in `agent-session.js`).
- In Pi 1.5.1 to 1.9.0, Pi calls the replacement editor factory immediately, but shows that editor only after the last inline extension dialog closes. The replacement editor is guarded before it appears.
- In Pi 1.5.1 to 1.9.0, the docs recommend the injected `keyText()` over the imported one, because an extension's own copy of Pi does not see the configured keys. The hint imports `keyText()` outside a renderer, where no injected copy exists. Pi's extension loader maps that import to Pi's own copy, so the hint names the configured keys.
