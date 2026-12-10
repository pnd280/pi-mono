# Isolate e2e fixtures from real projects and host state

[pi-subagents](../../README.md) · [Test fixtures](../../validation/README.md)

The offline e2e suites start real Pi [supervisors](../../GLOSSARY.md#tasks-and-processes), [children](../../GLOSSARY.md#tasks-and-processes), and [jobs](../../GLOSSARY.md#tasks-and-processes) with a scripted model that approves its own tool calls. This decision records the rules that keep those processes inside a disposable workspace, keep host state out of them, and make a leaked process fail its test.

## Problem

An approving fixture Pi launched in a real project, prompt text that becomes a shell command, or host environment variables that reach a child would let a test act on the developer's machine. A cleanup that runs before the leak check hides leaked processes.

## Decision

- `fixtureLaunch` reads `work/.pi-subagents-fixture` and checks that its content matches `"disposable subagents workspace\n"` before starting Pi with `--approve`, because the terminal launcher's `--reuse` option accepts any directory and must never launch an approving fixture Pi in a real project directory.
- `JOB_COMMANDS` defines every job shell command statically and `createStream`'s `ignore-abort` scenario executes a literal `bash` tool call, so prompt text only selects a fixed scenario and never becomes a command or file path; `JOB_COMMANDS` execute in the supervisor's working directory where tests create barrier files.
- The SDK test in [terminal-text.test.ts](../../validation/terminal-text.test.ts) stubs every existing `process.env` key to `undefined`, sets only `launch.options.env`, and clears `DEPTH_ENV` and `TASK_ID_ENV`, because real child processes spawned by the in-process supervisor inherit `process.env` and would lose fixture isolation if host variables remained.
- A passing test inspects the list from `remainingProcesses` before `killFixtureProcesses` runs, because the kill would otherwise hide a process leak. `cleanUp` in [fixture.ts](../../validation/fixture.ts) and the teardown of the SDK test in [terminal-text.test.ts](../../validation/terminal-text.test.ts) always save the list as `leaked` before the kill and assert that it is empty after it.
