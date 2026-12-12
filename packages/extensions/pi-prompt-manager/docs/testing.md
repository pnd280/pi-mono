# Prompt-manager test coverage for maintainers

[pi-prompt-manager](../README.md)

## Must not regress

### Collections

- **Critical, integration:** Invalid UTF-8, malformed JSON, and unsupported documents stay unavailable rather than becoming empty collections that a mutation can overwrite; a missing file counts as empty.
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

## Manual checks

Setup: from the repository root, run `vpr 'pi-prompt-manager#validate:terminal' regular` or `fullscreen`, and work in the printed `Fixture:` directory. Storage and the provider are offline and isolated, copying writes `clipboard.txt`, each collection starts with 40 entries, `pages` fills the transcript, and `--reuse <directory>` keeps a fixture.

| Do                                                                                                                     | Expect                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Type a draft, press **Ctrl+Shift+S**, find it in `/prompts drafts`, copy, preview, restore, then delete it.            | The editor clears, `clipboard.txt` matches, the restored text isn't submitted, and the entry is gone.          |
| Resize between 19 rows (inline) and 18 rows (overlay) both ways, with a search, a selection, and a scrolled preview.   | All are kept; a pending deletion confirmation is cancelled.                                                    |
| In fullscreen mode, submit `pages`, open the browser, and page in the list, the preview, and `/prompts drafts show 1`. | Only the focused view moves; after closing, the transcript pages again.                                        |
| Bind cancel only to **Ctrl+C**, then bind fixed-control keys to configured actions, and `/reload`.                     | The browser refuses to open, then the hints show only the keys that work.                                      |
| Run `/prompts drafts add "a b" $HOME --flag`, then `/prompts drafts show 01` and `show 999`.                           | The draft holds the text literally; `01` shows the usage, and `999` says the number is outside the collection. |
| Submit a template, and steering input that you withdraw; reload several times.                                         | "History" holds the unexpanded text and the steering input, each once.                                         |
| Give "Saved drafts" more than 1,000 records, one blank, and delete a valid draft.                                      | The status warns that a deletion can drop unusable records, and the deletion succeeds.                         |
| In two sessions of one fixture, delete in one a draft the other has selected, then delete it in the other.             | The second deletion is refused.                                                                                |
| On Linux, macOS, and WSL with an isolated clipboard, copy Unicode, large text, and control characters.                 | The native clipboard matches the source; on WSL it ends at the first NUL.                                      |
| On each supported filesystem, use foreign-owned paths, links, and overly permissive modes and ACLs.                    | Unsafe paths are refused, and repaired files are `0600` in `0700` directories.                                 |
| On native Windows, use an agent directory outside the profile, a junction, a mounted folder, and a case-only sibling.  | Each is refused without creating a directory; inside the profile, saves survive a reload.                      |

After changes to collection processing, search, or previews, run `vp env exec node --experimental-transform-types packages/extensions/pi-prompt-manager/validation/measure-interaction.ts` and check that `maximumStallMs` stays low and the terminal stays responsive.
