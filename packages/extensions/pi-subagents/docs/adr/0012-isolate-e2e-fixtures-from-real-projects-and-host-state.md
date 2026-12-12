# Isolate e2e fixtures from real projects and host state

[pi-subagents](../../README.md)

The e2e suites start real Pi supervisors, children, and jobs with a scripted model that approves its own tool calls.

## Problem

An approving fixture Pi in a real project, prompt text that becomes a shell command, or host variables that reach a child would let a test act on the developer's machine. A cleanup before the leak check hides leaked processes.

## Decision

- Every fixture Pi, which runs with `--approve`, starts through libs' `createPiLaunch`, which refuses a directory without the `.pi-validation-workspace` marker that `createValidationWorkspace` writes, because the terminal launcher's `--reuse` accepts any directory.
- Job commands come from the static `JOB_COMMANDS`, so prompt text only selects a fixed scenario and never becomes a command or path.
- The SDK test in [terminal-text.test.ts](../../validation/terminal-text.test.ts) stubs every `process.env` key, because the children of its in-process supervisor inherit `process.env`.
- Teardown records the remaining fixture processes before it kills them, and asserts that the list is empty.
