# Treat stored history, child records, and job files as untrusted input

[pi-subagents](../../README.md)

The supervisor bounds and checks data that it does not control where that data enters: recovered run records, records that a child sends, template files, writer-lease entries, and job logs at predictable paths in the shared temporary directory.

## Problem

An oversized run record is skipped during recovery, a child record outside its subtree can inject tasks or parent cycles, a parse error can copy a file's contents into a warning, a lease release can overtake a pending write, and a link planted at a log path can redirect a write or read.

## Decision

- Launch arguments, template prompt paths, and the description are bounded before a run record is saved, and recovery also measures the whole record against `RECORD_MAX_BYTES`, because paths resolve and lists combine after validation.
- The history reader skips a line that is not UTF-8 JSON, as Pi's loader does, because Pi ends an unfinished last record with a newline when it opens the file. An entry whose parent was skipped still fails the read.
- `TaskTree.accept` takes a descendant update from a direct child only for a task below that child that keeps its known parent, so a child cannot inject records outside its subtree or create a cycle.
- `readTemplateFile` reports only that a file is not valid JSON, because the parse error can contain file contents.
- `WriterLease` serialises entry writes and removals through one promise queue, because a resumed task's close path can release the lease while its launch path still adds the child's PID.
- `JobLog` creates the log with `wx+` and mode `0o600`, so it never follows a planted link. `readLogTail` compares the opened handle's `dev` and `ino` with its `lstat` as `bigint`, because Windows lacks `O_NOFOLLOW` and NTFS file IDs exceed safe integers.
