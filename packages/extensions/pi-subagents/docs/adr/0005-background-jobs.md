# Run background jobs beside Pi's bash

[pi-subagents](../../README.md)

A job is a long shell command, such as a build, server, or watcher, that runs while the model continues. Jobs have their own `job` and `job_abort` tools, registry, and session entries, and built-in `bash` does not change.

## Problem

Overriding `bash` with background parameters loses pi-tool-display's native shell cards, which identify the built-in tool by object identity and `sourceInfo.source === "builtin"`, and conflicts with other extensions that override `bash`. Letting the model start and kill processes through `bash` gives it no PID and no cleanup.

## Decision

- `job` builds on Pi's public `createBashToolDefinition` for the command prefix, environment, and status text, and owns its abort controller, so a turn abort does not stop a job.
- When another extension owns `bash`, the job tools are hidden and a `job` call checks again before it starts, so that a job never bypasses a sandbox.
- Jobs stop only when a session change is final, at `session_tree` with a changed leaf and at `session_shutdown`, because a later extension can still cancel a pre-event.
- The result body names the job's error, such as a signal or a log write failure, because Pi gives the result's details only to the interface and the model would otherwise see a log failure as `failed` with exit code 0.
- Task and job results share one delivery queue and its boundaries ([ADR 0006](0006-deliver-background-results-at-turn-end.md)).
