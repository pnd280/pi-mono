# Reduce the risk of signalling reused process and group IDs

[pi-subagents](../../README.md) · [Process shutdown](../shutdown.md)

A [child](../../GLOSSARY.md#tasks-and-processes) can leave members in its process group or start descendants in other groups, and its supervisor stops them by process ID. A process ID can be reused after its process is reaped; a process-group ID can be reused after no member of the old group holds it. Node.js has no handle that pins either target. These rules narrow the window in which a stop can signal a reused ID, but they do not close it: a group probe after the child's exit, or the wait between a probe and `SIGKILL`, can find a new group with the same number, and a descendant found by a scan can be reaped before it is signalled (see the [shutdown limits](../shutdown.md#limits)). This decision extends the process ownership of [ADR 0007](0007-own-job-processes-and-bound-logs.md).

## Problem

A signal sent to a reused ID can stop an unrelated process. Neither an ID saved from an earlier run nor a group number whose old group is gone establishes ownership of its current target.

## Decision

- `forceStop` resolves at once without a signal when `isAlive(child)` is false, that is, when Node has already recorded the child's exit code or signal.
- Otherwise `forceStop` sends the first group signal synchronously, in the same call to `stopGroup`. The child can have exited by then, but Node records an exit only when it reaps the child, so an unrecorded exit leaves an unreaped child that still holds its PID and PGID, and the PGID cannot have been reused when stopping begins.
- `stopGroup` sends the first `SIGTERM` directly, then requests waits of `GROUP_CHECK_MS` (50 ms) between probes of the group, and sends `SIGKILL` only if no probe has observed the group gone. A delayed wake, or the time between the last probe and `SIGKILL`, leaves a window in which the PGID can be reused.
- `signalGroup` maps `ESRCH` to `"gone"` because no member holds the PGID and the number can be reused, and maps `EPERM` to `"denied"` rather than treating it as gone because macOS can return `EPERM` for a process group whose members are all zombies, so `EPERM` does not prove that the group stopped.
- Every target PID of `terminateTree` comes solely from the live `ChildProcess` handle and the current `ps` scans rather than saved records, so stale PIDs from earlier runs are never signalled.
- Live discovery does not fully exclude PID reuse: a descendant that exits and is reaped between a `ps` scan and its `SIGSTOP` or `SIGKILL` can leave its PID to another process.
