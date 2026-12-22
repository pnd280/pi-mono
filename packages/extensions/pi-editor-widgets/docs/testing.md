# Editor-widget test coverage for maintainers

[pi-editor-widgets](../README.md)

## Must not regress

- **Critical, e2e:** Only an explicit **Ctrl+S** save in `/widgets` writes layout settings, so opening the menu, previewing edits, closing a dirty draft, and clicking the context widget leave the global and trusted-project settings files byte-for-byte unchanged.
- **Critical, integration:** A layout save in an untrusted project refuses the project scope, and a save writes only its own scope's settings file.
- **High, e2e:** Closing a dirty `/widgets` draft restores the effective saved layout.
- **High, e2e:** When the editor has focus, clicking the context widget in fullscreen mode keeps subsequent typing in the editor.
- **High, e2e:** After `/reload`, `/new`, `/resume`, and a switch to fullscreen mode, only the current session's widgets and statuses show, each once, and typing still reaches the editor.
- **High, e2e:** "Git changes" runs `git` only while it is placed: no `git` command runs before it is placed or after its last copy is removed and the layout saved, and while it is placed its counts follow a repository change without input in Pi.

## Implementation constraints

The code cannot carry these reasons.

- Layout measurements are invalidated in the `doRender` hook, not only in `requestRender`: keyboard input and fullscreen view-only frames bypass `requestRender`.
- Shutdown releases borrowed native widgets without disposing them; Pi's UI reset owns their disposal.
- [Git changes](../src/git-changes.ts) keeps one `git` process at a time and checks for cancellation before it watches the Git directory, so hiding the item never leaves a process or watch behind.

## Recheck on a Pi upgrade

No fingerprint, test, or type check covers this reliance on private Pi behaviour.

- [Built-in footer fields](../src/builtins.ts) copy Pi's native footer: the billing label, thinking level, session name, `~` abbreviation, git branch, and the compaction threshold from the selected model's reserve. Compare them with Pi's footer source.
  - The billing label copies only the rules that follow the Radius credit-pool check in Pi's `getBillingLabel` (`core/billing.js`): `(sub)` for Kimi Coding and subscription logins. The pool behind Pi's Radius `(sub)` and `(payg)` lives in module-private state in `core/radius.js`, so the copy omits it. Adopt the pool rule once Pi exports `getBillingLabel` or the pool.
- "Git changes" learns that a `!` command finished only from a changed `sessionManager.getEntryCount()`, because Pi has no event for it.
