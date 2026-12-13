# pi-subagents test coverage for maintainers

[pi-subagents](../README.md)

The e2e suites in [validation](../validation) run offline Pi supervisors and RPC children in disposable workspaces, with a scripted model.

## Must not regress

Launch and trust:

- **Critical, e2e:** Untrusted project settings cannot change launch configuration, templates, or the `subagent` description, or turn on `jobs`.
- **Critical, e2e:** Children receive the supervisor's project-trust flag, and a saved run with an unknown thinking level never replaces the latest valid run.
- **Critical, e2e:** `launch_args` reach the child before the extension's flags. Owned flags, `--`, a bare `--agent-dir`, a trailing value flag, and a `model` of `--agent-dir` are rejected before any side effect.
- **Critical, e2e:** A resume that omits `launch_args` and `template` reuses the latest run's `launch_args`.
- **Critical, unit:** The `subagent` description never shows a template's API key given as `--api-key KEY` or `--api-key=KEY` in its `launchArgs`.
- **Critical, e2e:** A global template's `launchArgs` cannot load an extension, skill, prompt template, theme, agent directory, or system-prompt file from the project.
- **Critical, e2e:** A resume from another working directory than the child file's fails before a child starts.
- **High, e2e:** Tools that an earlier extension turns off at session start stay off after the session's registration.

History, leases, and ownership:

- **Critical, integration:** Malformed records, ambiguous ancestry, and a child file with another session ID are never accepted as the task's history, and reads never change the file.
- **High, integration:** After Pi completes a record that a killed child left unfinished, also inside a UTF-8 character, the task stays readable and resumable.
- **Critical, e2e:** Only the writer-lease holder writes a child file. A forked supervisor cannot resume a task while its child runs, also after the original supervisor is killed.
- **Critical, integration:** A lease contender never removes an entry that its holder replaced during the check, and a process that failed to remove its own entry can take the lease again.
- **Critical, e2e:** Only owned tasks receive input, a descendant's result reaches its owner, and only the launching supervisor can resume or abort a task.
- **Critical, e2e:** Child-controlled text in cards, dialogs, the panel, and the viewers emits no terminal-control sequences.
- **High, e2e:** A resume keeps the task ID, session ID, and session file and excludes later runs; after the lease writers exit, it removes their stale entries.
- **High, e2e:** Tree selection stops a running background task, leaves no process, and the old binding adds nothing to the new one.
- **High, integration:** Malformed or oversized child RPC lines fail the connection, and oversized or non-regular history and lease files are rejected without blocking.

Jobs:

- **Critical, e2e:** `job` uses `shellPath` and `shellCommandPrefix`, and starts no command when another extension owns `bash`.
- **Critical, integration:** The log reader refuses a file, symbolic link, or FIFO that replaced the log path, without blocking.
- **High, integration:** No member of a job's process group survives the job, including background processes of its shell.
- **High, e2e:** A job log ends at most 16 MiB, and its header counts exactly the output bytes it omitted.

Task panel and background waits:

- **High, e2e:** The panel refuses to open while `tui.select.cancel` has only **Ctrl+C**.
- **High, e2e:** **Ctrl+B** in the panel moves a running foreground task to the background, and its blocked `subagent` call returns.
- **High, e2e:** An abort from the panel force-stops a child that ignores it, leaves no child process, and the task's transcript shows the shell call's recorded abort result, not a substitute.
- **High, e2e:** A held job keeps the run waiting after the final reply, and its result continues the same run.
- **High, e2e:** **Esc** ends the wait for background results while the task continues, and its result then arrives as an idle continuation.
