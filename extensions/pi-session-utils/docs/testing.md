# Session utilities test coverage for maintainers

[pi-session-utils](../README.md)

## Must not regress

- **Critical, e2e:** Untrusted project or ancestor settings cannot choose the naming provider.
- **High, e2e:** Invalid merged naming settings, an unavailable model, or an unsupported thinking level stop naming; it never falls back to the active model.
- **Critical, e2e:** Naming feedback never includes provider error text, which can carry credentials.
- **Critical, integration:** Parent lookup never modifies a session file, and an ID that matches several files is ambiguous, not missing.
- **High, e2e:** `--parent-session` records exactly one parent, already in the header that JSON mode prints first, and is not reapplied after `/reload` or child creation.
- **Critical, integration:** The file that `/sesh persist` writes keeps the branch, entry IDs, the parent link, and the current name and labels, including those changed on another branch. A cancelled switch removes only that file; a failed switch keeps it.
- **Critical, e2e:** After `/sesh persist`, Pi switches to the saved file: the next run sees the copied history, its turns are saved to that file, and automatic naming titles it.
