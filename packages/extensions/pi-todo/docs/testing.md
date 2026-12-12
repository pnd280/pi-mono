# Todo test coverage for maintainers

[pi-todo](../README.md)

## Must not regress

- **Critical, e2e:** A model-issued todo mutation is saved in the session branch, and replaying that branch reconstructs the same tasks and next ID.
- **Critical, e2e:** Nested tool calls can neither discover nor execute `todo`.
- **Critical, unit:** A rejected mutation leaves the tasks and next ID unchanged, including when the result would exceed the snapshot ceiling or the metadata is too deep to inspect.
- **Critical, unit:** Mutating a returned tool result in place cannot change live todo state or later results.
- **Critical, unit:** Replay restores the latest valid todo result on the current branch, or empty state if none is valid; an error result does not replace an earlier valid snapshot.
- **Critical, unit:** A `__proto__` metadata key is stored as an own property, a later `null` removes it, and neither changes any prototype.

## Manual checks

Setup: from the workspace root, run `vpr 'pi-todo#validate:terminal' regular` or `fullscreen`. The launcher starts an isolated, offline fixture and prints its directory; add `--reuse <directory>` after the mode to keep its settings. Submit `pages` for 40 long todos and a scrollable transcript, `seed` for one in-progress todo, and `hold` for a 30-second run.

| Do                                                                                                                                      | Expect                                                                                                                                                                              |
| --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| In fullscreen mode, submit `pages`, open `/todos`, and press **PageUp** and **PageDown** in the list and in details at 80×24 and 40×10. | Only the list or details move; the transcript stays still. `/todos` is never an overlay.                                                                                            |
| Bind the `tui.select.*` paging keys to other keys in the fixture's `agent/keybindings.json`, run `/reload`, and repeat.                 | The new keys page the browser. With `[]`, the footer shows "page up unavailable" and "page down unavailable".                                                                       |
| Close `/todos` and press the transcript paging keys; then type a character in the editor.                                               | The transcript pages again, the character appears, and the widget is visible again.                                                                                                 |
| Run `/new`, resize to 30×10, and open `/todos`.                                                                                         | The complete empty-list message and only the close hint are visible.                                                                                                                |
| In fullscreen mode, submit `seed`, run `/todos collapse`, and submit `hold`.                                                            | The working message shows "Checking composition · Other status" until **Escape** cancels the hold.                                                                                  |
| In regular mode, submit `seed`, run `/todos collapse`, and submit `hold`.                                                               | `/todos collapse` reports an error, the widget stays expanded, and only "Other status" shows.                                                                                       |
| In fullscreen mode, click the widget, then run `/reload` and `hold`.                                                                    | The widget and the todo activity toggle together; after the reload the activity shows once.                                                                                         |
| Submit `hold` and open `/working-message` while it runs; press the arrow and page keys.                                                 | Active entries, "Inactive component [fixture]" marked "inactive", and `unavailable.activity` marked "unavailable" are listed. Only the selection moves; the transcript stays still. |
| Reorder with **Shift+Up** and **Shift+Down**, press **Tab**, and with **Ctrl+S** save a project order, then a different global order.   | The working message changes only on save. Saving the global order reports that the project override remains active.                                                                 |
| Restart with `--reuse <directory>` and reopen `/working-message`.                                                                       | Both saved orders and the unavailable IDs are still there.                                                                                                                          |
| Make a change, set `workingMessage` to `null` in the settings file the menu shows, and press **Ctrl+S**.                                | An error is reported, the menu keeps the change, and the file is unchanged.                                                                                                         |
| Submit `seed`, open `/todos`, and close it.                                                                                             | The todo widget and "Fixture widget" both show.                                                                                                                                     |
