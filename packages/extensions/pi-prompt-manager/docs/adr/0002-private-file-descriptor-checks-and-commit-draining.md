# Check private files by descriptor and drain started commits

[pi-prompt-manager](../../README.md) · [Storage and recovery](../storage.md)

Several Pi sessions read and write the same private collections. A path check can pass for one file while the following open or permission change reaches a replacement, and shutdown can abandon a started write with its lock.

## Problem

Opening a device or FIFO can block, a file can grow after its size check, another owner's lock file must not be read, and a write must not start after shutdown began.

## Decision

### Descriptors and locks

- `privateOpen` runs an `lstat` preflight to refuse symlinks, hard links, and nonregular files before opening them; the descriptor checks that follow stay authoritative.
- `checkHandle` refuses `nlink > 1` but accepts `nlink === 0`, because lock release and atomic replacement unlink files whose descriptors are still open.
- `removeMacAcl` runs `/bin/chmod -N /dev/fd/3` on the validated descriptor instead of the path, so a replaced file can't receive the change.
- `boundedRead` reads `maxBytes + 1` bytes and fails if it gets them, because the file can grow after its size check.
- On `EEXIST`, `acquireLock` opens the existing lock through `privateOpen` without reading it, and never reclaims it, whatever its age.

### Shutdown

- A write scope must check its signal synchronously before it calls the atomic write and must track the whole returned promise, as `WriteLifetime.atomic` does, so no write starts after disposal and `dispose` waits for every write that did.
