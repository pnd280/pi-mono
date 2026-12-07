# Treat stored history, child records, and job files as untrusted input

[pi-subagents](../../README.md) · [Task history](../history.md) · [Background jobs](../jobs.md)

A supervisor handles data that it does not fully control: run records that it saves in [child files](../../GLOSSARY.md#history) and later recovers, task records that a child sends, template files that settings name, [writer-lease](../../GLOSSARY.md#history) entries in a directory that other processes share, and job logs at predictable paths in the shared temporary directory. This decision bounds and checks that data where it enters or leaves the supervisor, and it extends the storage and lease design of [ADR 0003](0003-keep-task-history-in-child-sessions.md). For a resumed task, the child's close path can release the lease while its separate launch path is still adding the child's process ID to the lease entry.

## Problem

An oversized run record is skipped during history recovery. A child record outside its subtree can inject tasks or parent cycles. A parse error can copy a template file's contents into a user-visible warning. A lease release that runs before a pending write can leave a published entry behind. A link planted at a job log's predictable path can redirect a log write or read.

## Decision

### Stored history and records

- `LAUNCH_ARGS_MAX_ITEMS` (`32`) and `LAUNCH_ARG_MAX_LENGTH` (`2048`) in [tool schema](../../src/tasks/tool-schema.ts) bound the submitted launch arguments, template launch arguments, and template prompt paths. `Tasks.submit` in [task registry](../../src/tasks/registry.ts) bounds the description for the child session name, tool details, and run record. These checks limit the data saved in a run record, but history recovery measures the serialised record data separately against `RECORD_MAX_BYTES` in [record limit](../../src/history/record-limit.ts): template paths are resolved and argument lists are combined after validation, and the model has no corresponding length limit.
- `TaskTree.accept` stores and immediately publishes, with `"immediate"` urgency, a descendant update from direct task `child` only when `parent_task_id` is non-null and belongs to `child`, `task_id` is neither this supervisor's `parent` nor `child` or an ancestor of `child`, and any already-known task keeps its existing `parent_task_id`, so a child cannot inject records outside its subtree or introduce parent cycles.

### Settings diagnostics

- `readTemplateFile` discards the error from `JSON.parse` and reports only that the file is not valid JSON, because the parse error message can contain file contents that must not leak into user-visible warnings.

### Lease entries

- `WriterLease` serialises entry writes and removals through its internal promise `queue`, so a `release` call cannot execute before a pending `add` write and leave a published entry behind.

### Job logs

- `JobLog` opens `pi-job-<job_id>.log` in the OS temporary directory with `wx+` and mode `0o600`. Like Pi's own output files, it uses exclusive creation, so it does not follow a link already at the log path. The mode restricts access to the owner on Linux and macOS; on Windows the temporary directory's access rules govern who can read and write the file.
- Because Windows lacks `O_NOFOLLOW` and `O_NONBLOCK`, `readLogTail` compares the opened handle's `dev` and `ino` against the earlier `lstat` result using `bigint: true`, so 64-bit NTFS file IDs do not lose precision as JavaScript numbers.
