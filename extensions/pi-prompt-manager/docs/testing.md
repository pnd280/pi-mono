# Prompt-manager test coverage for maintainers

[Package](../README.md) · [Testing policy](../../../../docs/agents/testing.md#coverage)

This package tests collection formats, retention, activation, and its [private-file protocols](../src/private-files/README.md), while libs owns the shared browser. The tests use temporary directories, never your settings or collections.

## Must not regress

### Collections

- **Critical, integration:** Invalid UTF-8 inside an otherwise valid document, malformed JSON, and unsupported collection documents stay unavailable rather than becoming empty collections that a mutation can overwrite. A missing file counts as empty.
- **Critical, integration:** A mutation from the current process waits while a separate process holds the collection lock mid-write, and both committed records survive.
- **Critical, integration:** Reading history after `historyRetention` is lowered keeps every stored record; only a committed capture applies the new retention.
- **Critical, integration:** Failed replacements leave stored bytes unchanged.
- **Critical, integration:** The repository refuses unsafe private-file paths.
- **Critical, unit:** Draft additions that exceed capacity are refused without evicting existing drafts.
- **Critical, unit:** Deletion requires the selected UUID to stay unique, compared case-insensitively, among usable records in the latest locked collection, with the exact text and original `recordedAt` value unchanged; an absent `recordedAt` does not match `null`. A successful deletion keeps unrelated document metadata, including an own `__proto__` key.
- **Critical, unit:** A collection with non-finite numeric metadata stays read-only.
- **High, integration:** Cleanup warnings after a commit stay committed outcomes, not failed writes that the extension retries.

### Private files

- **Critical, integration:** Private reads return exact bytes within the caller limit and reject larger files.
- **Critical, integration:** Private-file access refuses a nonregular file, such as a FIFO, before opening it.
- **Critical, integration:** On Linux, a file created by atomic replacement in a directory with a default POSIX ACL grants no effective access to other users, and a private read removes broadened effective ACL access.
- **Critical, integration:** Atomic replacement leaves the previous destination unchanged on every pre-commit failure.
- **Critical, integration:** Private-file access rejects foreign ownership before repairing permissions.
- **Critical, integration:** Private-file access rejects final-path symlinks and hard-linked files without changing their permissions or contents.
- **Critical, integration:** Private-file lock acquisition does not reclaim an existing lock, whatever its age.
- **Critical, integration:** Releasing a private-file lock never removes a lock whose token or inode changed.
- **Critical, integration:** Private-file transactions acquire the data path's lock before reading the bytes supplied to the update callback.
- **Critical, integration:** Without POSIX owner IDs, private storage refuses a directory outside the user profile before it creates it, and works inside the profile without owner or mode checks. Private children stay confined beneath a trusted root.

### Activation and capture

- **Critical, e2e:** Notifications about a failed capture, a failed collection mutation, or a failed clipboard copy never contain the prompt text or the collection contents. The clipboard case runs only a fixture Wayland helper, which must receive the text.
- **Critical, e2e:** Shutdown waits for a draft commit that has started.
- **High, e2e:** In RPC mode, the extension registers no command or shortcut, captures no input, and creates no storage.
- **High, e2e:** History captures only live interactive TUI input, as typed before input-chain transforms, and never replays earlier input on reload.

## Not tested

- Clipboard helper transport, deadlines, and process groups, collection processing in the worker, session-expiry cancellation, transaction cancellation, and recovery of oversized collections are below the bar for automated tests. The [manual validation checks](validation.md) cover clipboard and storage behaviour.
- Installed-CLI loading and process exit in print mode are not tested here; the [release check](../../../../docs/release-testing.md) owns them. Collection-worker loading in the installed tree is below the severity bar, because a failed worker leaves collections of 1 MiB or more unavailable with a visible error and stored data unchanged.
- History deduplication, search preparation and ranking, browser rows, command syntax, and editor restore timing are below the severity bar. The [manual validation checks](validation.md) cover browser rows, command syntax, and editor restoration; history deduplication and ranking order have no dedicated check. The live-input scenario also checks capture ordering as part of the capture invariant.
- Settings parsing and fallback are below the severity bar.
- Unlocked reads during an atomic replacement on POSIX are not tested, because the race shows only under many concurrent replacements. The [storage permissions and writes check](validation.md#storage-permissions-and-writes) covers it.
- Input typed or restored while a draft save is pending is not tested, because exposing it needs an SDK editor scenario that holds the locked draft write open while the editor changes, and the maintainers declined that scenario. `saveEditor` clears the editor only when the editor text and the restore revision still match what it saved; review changes to that check by hand.
- Event-loop responsiveness during large collection processing is below the severity bar. The [interaction measurement](validation.md#interaction-measurement) covers it.
- Libs owns the shared browser geometry.
- Pi owns native editor history.
- Delivery to the OS clipboard is not tested because capturing stdin does not prove native clipboard behaviour. The [manual checks](#manual-checks) cover it.

## Manual checks

For delivery to the OS clipboard and filesystem permissions and ACL guarantees outside Linux, use the isolated [platform checks](validation.md#platform-checks).
