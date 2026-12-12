# Reduce the risk of signalling reused process and group IDs

[pi-subagents](../../README.md)

A supervisor stops a child's process group and descendants by ID. Node.js has no handle that pins a process or group, so these rules narrow the window in which a signal reaches a reused ID; they do not close it.

## Problem

A process ID can be reused once its process is reaped, and a group ID once no member holds it. A signal to a reused ID stops an unrelated process.

## Decision

- `forceStop` sends nothing when Node has recorded the child's exit, and otherwise sends the first group signal synchronously: an unrecorded exit means an unreaped child that still holds its PID and group ID.
- `stopGroup` probes the group every 50 ms and sends SIGKILL only if no probe found it gone.
- `signalGroup` treats `ESRCH` as gone and `EPERM` as denied, because macOS returns `EPERM` for a group whose members are all zombies.
- `terminateTree` takes every PID from the live `ChildProcess` and current `ps` scans, never from saved records.
