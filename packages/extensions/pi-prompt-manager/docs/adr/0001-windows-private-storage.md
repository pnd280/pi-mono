# Trust the user profile for private storage on Windows

[pi-prompt-manager](../../README.md) · [Storage and recovery](../storage.md)

On POSIX, private files require the current user's ownership and modes `0700` and `0600`. Native Windows has no POSIX owner IDs (`process.getuid` is undefined), and Node's `chmod` changes only the read-only attribute. A new file in a Windows user profile inherits an ACL that admits only the user, `SYSTEM`, and administrators.

## Problem

Checking ACLs with `Get-Acl` or `icacls` starts a process for every read and write and checks a path, not the open descriptor. A native add-on would need a build step the workspace doesn't have. Refusing Windows would leave the extension unavailable there.

## Decision

### Trust the inherited ACL

- When `process.getuid` is undefined, storage must lie inside the user profile and checks skip owners and modes. Containment is decided by file identity (`dev` and `ino` as big integers), never by path text, because `path.relative` ignores case and `lstat` follows mounted folders to another volume.
- Before `mkdir`, the walk from the parent's real path must reach the profile's identity on the profile's volume, so a refused directory is never created. After `open`, the directory's real path must still have the opened identity, so a replacement after the open fails.
- Windows has no `O_NOFOLLOW`, so `lstat` runs before `open` and the descriptor must match its `dev` and `ino`; links and junctions at the final path fail.

### Consequences

- An ACL broadened inside the profile, or a profile on a network drive, isn't detected.
- On ReFS, file IDs aren't guaranteed unique, so a storage root configured outside the profile could pass the ancestry walk by collision.
- Reopen this decision if Node exposes the security descriptor of an open file.
