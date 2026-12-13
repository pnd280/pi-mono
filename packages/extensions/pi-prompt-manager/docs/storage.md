# Storage and recovery

[pi-prompt-manager](../README.md)

Read this when a collection is reported as unavailable or read-only, or before you edit a collection by hand.

## Storage requirements

Use a local Linux, macOS, or WSL filesystem that enforces POSIX owners and permissions, or, on native Windows, an agent directory inside the user profile. Network filesystems aren't supported. Anything else makes storage unavailable.

- On POSIX systems, directories use mode `0700` and files `0600`, and storage owned by another user is refused.
- Symlinks below the agent root, hard-linked files, and data files that aren't regular files are refused. The agent root itself may be a symlink, and symlink aliases of a working directory share its collections.
- On native Windows, storage relies on the user profile's inherited access rights. A storage directory outside the profile, a junction, or a mounted folder is refused before anything is created. Access rights broadened inside the profile, or a profile on a network drive, aren't detected, and on ReFS, whose file IDs aren't guaranteed unique, a directory outside the profile can pass the check.
- Replacing a file is atomic across process crashes but isn't guaranteed to survive a power loss.

## Document format

Each collection is UTF-8 JSON with the canonical working directory and entries in newest-first order:

```json
{
  "cwd": "/absolute/path/to/project",
  "entries": [
    {
      "id": "7f22dce2-61f2-41b5-86bf-92076b94c123",
      "text": "Review the storage changes.\n",
      "recordedAt": "2026-01-01T12:00:00.000Z"
    }
  ]
}
```

- Text must not be blank. IDs are UUIDs, compared without regard to case.
- Unknown fields and original timestamps are kept on every write. Numbers keep their JavaScript double value, so an integer beyond 2^53 is rounded.
- Escaping, unknown fields, and formatting count toward the file-size limits in the [README](../README.md#limits).

## Recovery states

The extension never overwrites a collection it can't fully read, and never migrates or repairs one for you. Each collection fails independently.

| State              | Cause                                                                   | What still works                                                                 |
| ------------------ | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Unavailable        | Invalid UTF-8 or JSON, an invalid document, or a file above 64 MiB.     | Nothing; repair by hand. A missing file counts as empty.                         |
| Read-only          | Usable records with invalid UUIDs, or numbers that parse as non-finite. | Inspecting, copying, and restoring.                                              |
| Ambiguous deletion | Usable records with duplicate UUIDs.                                    | Everything except deleting those records.                                        |
| Oversized drafts   | More drafts, text, or bytes than the limits allow.                      | Only deletion, which must shrink the file. Beyond 5,000 records, repair by hand. |

Records that aren't usable, such as blank text, are ignored, and the browser status warns that a deletion can drop them.

## Manual repair

Setup: stop every Pi session in the working directory, including through symlink aliases. Keep backups private; they hold your prompts.

1. Find the collection directory. If the document's `cwd` is unreadable, compute its name:

   ```sh
   node -e 'console.log(require("node:crypto").createHash("sha256").update(require("node:fs").realpathSync(process.argv[1])).digest("hex"))' /absolute/path/to/project
   ```

2. Back up the file privately. On Linux, macOS, and WSL:

   ```sh
   collection='/absolute/path/to/history.json'
   umask 077
   cp -- "$collection" "$collection.backup"
   ```

   On native Windows, copy it inside the user profile.

3. Repair the document: keep the canonical `cwd`, newest-first order, each kept `text` exactly, the original `recordedAt`, and unknown fields. Give invalid or duplicate IDs new UUIDs, and remove whole records rather than shortening text.
4. Keep the file's permissions, then reopen the browser.

The extension never removes abandoned locks or temporary files. After you confirm that no session holds it, remove `history.json.lock` or `drafts.json.lock` to unblock changes. Inspect `.tmp` files with UUID suffixes before you remove them; they may hold a save that wasn't committed. A cleanup warning after a save means the save succeeded; saving again creates a second draft.
