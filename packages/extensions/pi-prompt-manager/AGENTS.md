# [pi-prompt-manager](README.md) development

- Register input, startup shortcuts, and shutdown only through the input chain (`@pi-mono/libs/input-chain`) and the lifecycle coordinator (`@pi-mono/libs/lifecycle`).
- Never put prompt text, collection contents, raw OS errors, or paths in a notification. Show an error's message only for `PromptError`, `PrivateFileError`, and `NativeClipboardError`, whose texts are fixed; any other error becomes a generic text.
- [Private files](src/private-files/index.ts) are the only way to touch storage: use one `PrivateFileTransactions` instance and key per file, pass a `WriteLifetime` as the scope, and never retry a `committed` result that carries cleanup warnings.
- A write scope checks its signal synchronously before it starts a write and tracks the whole returned promise, as `WriteLifetime.atomic` does, so no write starts after shutdown and `dispose` drains every started one.
- Check private files on the open descriptor; a path check can reach a replacement. `privateOpen` refuses links and nonregular files by `lstat` before opening (a FIFO open can block), `checkHandle` accepts `nlink === 0` because lock release and atomic replacement unlink open files, and `removeMacAcl` runs on `/dev/fd/3`, never the path.
- `boundedRead` reads `maxBytes + 1` bytes, because the file can grow after its size check. `acquireLock` never reads or reclaims an existing lock, whatever its age.
- Without POSIX owner IDs (native Windows), storage must lie inside the user profile, decided by `dev` and `ino` identity, never path text, and checked before `mkdir` and again on the opened directory; the inherited profile ACL is trusted, and owners and modes are not checked.
- Keep unknown keys on rewrite: `validDocument` keeps the original parsed object (Zod drops own `__proto__` keys from its copy), and `finiteNumbers` walks own properties.
- `retainHistory`'s size estimate must equal `encode` exactly: too low fails the final size check, too high silently drops history that fits.
- `processRequest` copies the raw bytes with `Uint8Array.from` before transferring them to the worker; transferring a `Buffer`'s store detaches the caller's buffer, and Node refuses to transfer the shared pool.
- `fuzzyScore` in [ranking](src/ranking.ts) mirrors `fuzzyMatch` in `@earendil-works/pi-tui` (`dist/fuzzy.js`), including the letter/digit transposition fallback; compare them on every Pi update.
- The [clipboard](src/clipboard.ts) starts helpers from `/`, as Pi's own clipboard commands do, because WSL can't start `powershell.exe` from a directory path longer than `MAX_PATH`.
