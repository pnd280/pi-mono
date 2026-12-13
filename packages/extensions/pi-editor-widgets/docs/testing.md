# Editor-widget test coverage for maintainers

[pi-editor-widgets](../README.md)

## Must not regress

- **Critical, e2e:** Only an explicit **Ctrl+S** save in `/widgets` writes layout settings, so opening the menu, previewing edits, closing a dirty draft, and clicking the context widget leave the global and trusted-project settings files byte-for-byte unchanged.
- **Critical, integration:** A layout save in an untrusted project refuses the project scope, and a save writes only its own scope's settings file.
- **High, e2e:** Closing a dirty `/widgets` draft restores the effective saved layout.
- **High, e2e:** When the editor has focus, clicking the context widget in fullscreen mode keeps subsequent typing in the editor.
- **High, e2e:** After `/reload`, `/new`, `/resume`, and a switch to fullscreen mode, only the current session's widgets and statuses show, each once, and typing still reaches the editor.
- **High, e2e:** "Git changes" runs `git` only while it is placed: no `git` command runs before it is placed or after its last copy is removed and the layout saved, and while it is placed its counts follow a repository change without input in Pi.
