# Editor-widget test coverage for maintainers

[pi-editor-widgets](../README.md)

## Must not regress

- **Critical, e2e:** Only an explicit **Ctrl+S** save in `/widgets` writes layout settings, so opening the menu, previewing edits, closing a dirty draft, and clicking the context widget leave the global and trusted-project settings files byte-for-byte unchanged.
- **Critical, integration:** A layout save in an untrusted project refuses the project scope, and a save writes only its own scope's settings file.
- **High, e2e:** Closing a dirty `/widgets` draft restores the effective saved layout.
- **High, e2e:** When the editor has focus, clicking the context widget in fullscreen mode keeps subsequent typing in the editor.

## Manual checks

Setup: run workspace Pi in a trusted project with this extension and a widget contributor, such as pi-todo with an unfinished todo; for remapped keys, edit `agent/keybindings.json` and run `/reload`. Check regular and fullscreen modes at 80×24 and 40×10.

| Do                                                                                                                             | Expect                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| In `/widgets`, reorder, copy, hide, and re-add widgets, resize the terminal, then close the menu.                              | The selection and draft survive the resize, every copy of a mouse-aware widget responds, and the editor has focus.                    |
| Remap `tui.select.*` onto **a**, **Tab**, **j**, and **k**, and `tui.altScreen.pageDown` onto a menu key, then use the menu.   | The selection action wins, the transcript doesn't scroll, and the hints show only the keys that work.                                 |
| Hold a settings lock or make the settings file malformed, press **Ctrl+S**, then fix it and press **Ctrl+S** again.            | The first save shows an error and keeps the draft; the second saves it, and the success message clears after three seconds.           |
| Narrow the terminal, then widen it.                                                                                            | Rows wrap whole items in order, and shared rows return when wide again.                                                               |
| Place a Kitty image widget, alone and captioned, in several regions, then shrink the terminal.                                 | Each copy takes a full-width row with its complete image, and clipping stops before it.                                               |
| Run `/reload`, `/new`, `/resume`, and a mode switch, then type and click the token and context widgets.                        | Only registered widgets show, text goes to the editor, and each display toggles on its own.                                           |
| Load another custom-footer extension, then disable it and run `/reload`.                                                       | A footer-conflict warning shows, then this extension's footer layout returns.                                                         |
| In a Git repository with staged, unstaged, and untracked changes, trace `execve`, add "Git changes", then `git add` elsewhere. | No `git` runs before the item is placed; then the counts show and update without input in Pi.                                         |
| Remove every copy of "Git changes", save, and change the repository.                                                           | The trace shows no new `git` commands.                                                                                                |
| Start Pi with `--no-session` and place "No session".                                                                           | The crossed-out floppy disk icon shows in the warning colour; without the flag the item takes no space.                               |
| Run a prompt in print, JSON, and RPC modes with an empty agent directory, and `/widgets` over RPC.                             | No widget, status, or footer output appears, `/widgets` reports that it needs the interactive TUI, and no `settings.json` is created. |
