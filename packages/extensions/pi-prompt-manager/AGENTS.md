# [pi-prompt-manager](README.md) development

- Register shutdown only through the lifecycle coordinator (`@pi-mono/libs/lifecycle`).
- Notifications never carry prompt text, collection contents, raw OS errors, or paths: show an error's message only for `PromptError`, `PrivateFileError`, and `NativeClipboardError`, whose texts are fixed.
- Touch storage only through [private files](src/private-files/): one `PrivateFileTransactions` instance and key per file, with a `WriteLifetime` as the scope.
- [Implementation constraints](docs/testing.md#implementation-constraints): before editing private files, collection encoding or worker processing, fuzzy matching (`fuzzyScore`, `fuzzy`), or the clipboard.
- [Pi reliance](docs/testing.md#recheck-on-a-pi-upgrade): before editing fuzzy matching (`fuzzyScore`, `fuzzy`), and on a Pi upgrade.
