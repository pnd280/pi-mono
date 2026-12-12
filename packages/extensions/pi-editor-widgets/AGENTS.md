# [pi-editor-widgets](README.md) development

- [Built-in footer fields](src/builtins.ts) copy Pi's native footer: the "(sub)" marker, thinking level, session name, `~` abbreviation, git branch, and the compaction threshold from the selected model's reserve. No fingerprint covers that footer, so compare it with Pi's footer source on every Pi update.
- Invalidate layout measurements in the `doRender` hook, not only in `requestRender`: keyboard input and fullscreen view-only frames bypass `requestRender`.
- Shutdown releases borrowed native widgets without disposing them; Pi's UI reset owns their disposal.
- [Git changes](src/git-changes.ts) learns that a `!` command finished only from a changed `sessionManager.getEntryCount()`, because Pi has no event for it. Keep one `git` process at a time and check for cancellation before watching the Git directory, so hiding the item never leaves a process or watch behind.
