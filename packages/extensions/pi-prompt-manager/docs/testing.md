# Prompt-manager test coverage for maintainers

[pi-prompt-manager](../README.md)

## Must not regress

### Collections

- **Critical, integration:** Invalid UTF-8, malformed JSON, and invalid documents stay unavailable rather than becoming empty collections that a mutation can overwrite; a missing file counts as empty.
- **Critical, integration:** A mutation waits while another process holds the collection lock mid-write, and both committed records survive.
- **Critical, integration:** Lowering `historyRetention` prunes nothing on read; only the next committed capture applies it.
- **Critical, integration:** Failed replacements leave stored bytes unchanged.
- **Critical, unit:** Draft additions beyond capacity are refused without evicting drafts.
- **Critical, unit:** Deletion requires the selected UUID to stay unique, case-insensitively, with the exact text and original `recordedAt` unchanged, and keeps unrelated metadata, including an own `__proto__` key.
- **Critical, unit:** A collection with non-finite numeric metadata stays read-only.
- **High, integration:** Cleanup warnings after a commit stay committed outcomes and are never retried.

### Private files

- **Critical, integration:** Private reads return exact bytes within the caller limit and reject larger files.
- **Critical, integration:** Access refuses FIFOs before opening them, foreign ownership before repairing permissions, and final-path symlinks and hard links without changing them.
- **Critical, integration:** On Linux, files in a directory with a default POSIX ACL grant other users no effective access, and a private read removes broadened ACL access.
- **Critical, integration:** Locks are never reclaimed, whatever their age, and release never removes a lock whose token or inode changed.
- **Critical, integration:** Transactions acquire the lock before reading the bytes passed to the update.
- **Critical, integration:** Without POSIX owner IDs, storage outside the user profile is refused before it is created.

### Activation and capture

- **Critical, e2e:** Notifications about failed captures, mutations, and clipboard copies never contain prompt text or collection contents.
- **Critical, e2e:** Shutdown waits for a draft commit that has started.
- **High, e2e:** In RPC mode, the extension registers no command or shortcut, captures no input, and creates no storage.
- **High, e2e:** History captures only live interactive input, as typed before input-chain transforms, and never replays it on reload.
- **High, e2e:** A draft saved from the editor can be found, copied, restored into the editor without being submitted, and deleted.
- **High, e2e:** A draft save that fails leaves the editor text unchanged.

## Manual checks

| Do                                                                                                                                    | Expect                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| On macOS, grant another user read access to `drafts.json` with `chmod +a`, then save a draft.                                         | `ls -le` shows no ACL entry on `drafts.json`, and its mode is `0600`.                                           |
| On native Windows, set the agent directory to a folder inside the profile that is a mount point of another volume, then save a draft. | The save is refused, and nothing is created on the mounted volume.                                              |
| Give "Saved drafts" 1,001 records, one of them with blank text, open `/prompts drafts`, and delete a valid draft.                     | The status reads "Recovery: delete can drop unusable records.", and the deletion keeps every other valid draft. |
