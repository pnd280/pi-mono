# Own job processes through cleanup and bound their logs

[pi-subagents](../../README.md)

The [job runner](../../src/jobs/process.ts) owns each job's shell from spawn until its process group is gone, and the [log writer](../../src/jobs/log.ts) keeps one bounded file.

## Problem

Pi's public bash operations return an exit code without a process handle, so a quiet background member of the shell's group outlived its job. Passing output to Pi's accumulator as well as a job file made two unbounded logs.

## Decision

### Processes

- The runner spawns the shell itself with Pi's public `getShellConfig`, so it needs no private Pi API.
- On Linux and macOS, completion, timeout, abort, and shutdown wait for the process group to be gone, through the child platform module's `forceStop`. A job stays active until then, and a cleanup failure fails it.
- On Windows, the runner waits for `taskkill /F /T` and reports its errors.
- Pi's tracked-children cleanup does not cover these processes, so each registry keeps a synchronous Node `exit` listener while it owns processes: SIGKILL on Unix, detached `taskkill` on Windows.
- A child keeps its stderr error listener after the cleanup-report wait times out, because Node can emit `EPIPE` after the write callback and crash the child during shutdown.

### Logs

- The log holds at most 16 MiB including a JSON header with the omitted-byte count, and on overflow keeps the newest 8 MiB. Keeping half avoids a rewrite for every chunk; readers take the count only from the header.
- The writer creates the file exclusively with mode `0o600` and rewrites through the same handle, never reopening the path. A rewrite invalidates the header first and writes it last, so readers that check it before and after a read never mix old and new output.
- Pending writes are bounded at 16 MiB; overflow fails the job instead of waiting for the queue.
- No output reaches Pi's accumulator, so there is no second log.
