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

## Manual checks

Run `vpr 'pi-subagents#validate:terminal' regular` from the repository root, then repeat with `fullscreen`. The launcher turns on `jobs`, loads only this package and an offline provider, and prints a disposable workspace for `--reuse <directory>`; prompts name the fixture scenarios in [provider.ts](../validation/provider.ts). Delete `work/run-release` and `work/job-release` before each check that creates them. Exit Pi and check that no fixture process remains before you delete the workspace.

| Do                                                                                                                        | Expect                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Run `delegate-launch-args`, then expand its card.                                                                         | The card shows `status`, `model`, `usage`, and `task`; expansion adds the `args` row, the full ID, the prompt, and the result.           |
| Run `delegate-display` at 40 columns.                                                                                     | Wide characters and control sequences fit the width, and no raw control reaches the terminal.                                            |
| Run `background-slow`, inspect the widget, open the panel with **Ctrl+Alt+S**, and press **Ctrl+B** on a foreground task. | The widget counts the task. The panel row shows the model, elapsed time, and context; the promoted task shows `◐`, and its call returns. |
| Resize the panel to 40×10, then below ten rows.                                                                           | At 40×10, borders, one list row, and the first hint row remain. Below ten rows, only the close hint and a resize instruction show.       |
| Open a task with **Enter**, press **Ctrl+O**, scroll to both ends, and close it.                                          | Tool rows match Pi's native transcript, only the transcript scrolls, and the panel keeps its view and selection.                         |
| Abort `delegate-stubborn` from the panel, then reopen its transcript.                                                     | The shell call shows its recorded abort result or "Interrupted", with no invented result or duration.                                    |
| Let `resume-id <task_id>` finish, then `/reload` and reopen the panel.                                                    | The row shows the usage of both runs before and after the reload.                                                                        |
| Remap `tui.select.*` and `app.tools.expand` in the fixture's `agent/keybindings.json`, then `/reload`.                    | The panel and viewers use the new keys and name them in the footer; with cancel bound only to **Ctrl+C**, the panel refuses to open.     |
| Run `background-late`, press **Esc** during "Waiting for background results", then create `work/run-release`.             | **Esc** ends the wait while the task continues; its result then arrives in Pi's default message box.                                     |
| Run `job-stream`, open its log viewer, then create `work/job-release`.                                                    | The viewer follows new output every second, then shows `✓ completed` and `exit code 0`.                                                  |
| Run `held-job-barrier`, then create `work/job-release` after the final reply.                                             | The run waits with "Waiting for background results", and the job's result continues the same run.                                        |
| Run `job-retention` and watch `wc -c` of its log until `Fixture retention checkpoint 64`.                                 | The log never exceeds 16,777,216 bytes, and **Home** in the viewer shows `[Earlier output omitted: N bytes]` matching the header.        |
