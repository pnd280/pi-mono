# Private-file descriptor checks and commit draining

[pi-prompt-manager](../../README.md) · [Private-file integration](../../src/private-files/README.md)

Prompt collections hold private text that several Pi sessions read and write at once. This decision records the descriptor and lock checks in [`src/private-files/`](../../src/private-files/index.ts) that a path-based shortcut would weaken, and the ordering that lets shutdown stop new writes without abandoning a started commit or its lock. It leaves the Windows user-profile rules to [ADR 0001](0001-windows-private-storage.md).

## Problem

A check on a path can pass for one file and an open or a permission change can then reach another that replaced it. Opening a device or a FIFO can block, a file can grow after its size check, and another owner's lock file must not be read. At shutdown, a write must not start after disposal began, and a started write that disposal does not track can be abandoned with its lock.

## Decision

### Descriptors, reads, and locks

- `checkHandle` refuses files with `nlink > 1` while accepting `nlink === 0`, because lock release or atomic replacement can unlink a file while its descriptor is open, and an unlinked descriptor stays private whereas multiple links expose another path to the same file.
- `removeMacAcl` passes the already validated descriptor to `/bin/chmod -N /dev/fd/3` on stdio fd `3` instead of reopening the path, so a file that replaces the path after validation cannot receive the ACL change.
- `privateOpen` runs an `lstat` preflight before `open` to reject symlinks, hard links, and nonregular files before opening them, because opening a device or FIFO can block or trigger side effects; the descriptor checks that follow remain authoritative.
- `boundedRead` reads up to `maxBytes + 1` bytes and throws `ReadLimitError` if it gets them, because the file can grow past the limit after its size check.
- When `open` reports `EEXIST`, `acquireLock` opens and closes the existing lock path through `privateOpen` without reading its bytes, so unsafe artifacts such as symlinks or foreign-owned files are refused without inspecting a competing owner's contents.

### Cancellation and shutdown draining

- The atomic scope that `transact` passes its write to must check its signal synchronously before it calls the write and must track the whole returned promise, as `WriteLifetime.atomic` does, so no write starts after disposal began and `WriteLifetime.dispose` waits for every write that did start.
