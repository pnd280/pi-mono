# [pi-prompt-manager](README.md) development

- Register input, startup shortcuts, and shutdown only through the input chain (`@pi-mono/libs/input-chain`) and the lifecycle coordinator (`@pi-mono/libs/lifecycle`).
- Never put prompt text, collection contents, raw OS errors, or paths in a notification; read [ADR 0003](docs/adr/0003-preserve-prompt-data-and-keep-it-out-of-diagnostics.md) before changing storage or error handling.
- [Private files](src/private-files/index.ts) are the only way to touch storage: use one `PrivateFileTransactions` instance and key per file, pass a `WriteLifetime` as the scope ([ADR 0002](docs/adr/0002-private-file-descriptor-checks-and-commit-draining.md)), and never retry a `committed` result that carries cleanup warnings. [ADR 0001](docs/adr/0001-windows-private-storage.md) covers native Windows.
- `fuzzyScore` in [ranking](src/ranking.ts) mirrors `fuzzyMatch` in `@earendil-works/pi-tui` (`dist/fuzzy.js`), including the letter/digit transposition fallback; compare them on every Pi update.
- The [clipboard](src/clipboard.ts) starts helpers from `/`, as Pi's own clipboard commands do, because WSL can't start `powershell.exe` from a directory path longer than `MAX_PATH`.
