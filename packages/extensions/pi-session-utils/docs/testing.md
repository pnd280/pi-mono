# Session utilities test coverage for maintainers

[pi-session-utils](../README.md)

## Must not regress

- **Critical, e2e:** Untrusted project or ancestor settings cannot choose the naming provider.
- **High, e2e:** Invalid merged naming settings, an unavailable model, or an unsupported thinking level stop naming; it never falls back to the active model.
- **Critical, e2e:** Naming feedback never includes provider error text, which can carry credentials.
- **Critical, integration:** Parent lookup never modifies a session file, and an ID that matches several files is ambiguous, not missing.
- **High, e2e:** `--parent-session` records exactly one parent, already in the header that JSON mode prints first, and is not reapplied after `/reload` or child creation.
- **Critical, integration:** The file that `/sesh persist` writes keeps the branch, entry IDs, the parent link, and the current name and labels, including those changed on another branch. A cancelled switch removes only that file; a failed switch keeps it.

## Manual checks

Setup: a configured `titleModel` with `autoTitle` on, and a real provider.

| Do                                                                                    | Expect                                                                                                                 |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Start `pi --no-session`, send a prompt, run `/sesh persist`, and send another prompt. | A notification names the saved file, and once the run ends, `/resume` lists the session with a 3 to 6 word title.      |
| Run `/sesh create-empty-child`.                                                       | "Created an empty child session." shows, and the new session file's header names the previous file as `parentSession`. |
