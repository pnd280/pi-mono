<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.png" />
  <img alt="Two task viewers show the steps of a parser review and a docs review. The supervisor session shows a subagent card for each task with the task's last reply, and then a summary of both replies." src="docs/assets/banner-light.png" />
</picture>

# pi-subagents

Long reviews and parallel investigations fill one conversation with every intermediate step. pi-subagents runs each piece as a task in a separate Pi process and returns only its final result to your conversation, with configurable nesting depth, capacity, and result delivery, task templates, optional background shell jobs, a task panel, the position of its "Waiting for background results" working message, and your own instructions for the `subagent` tool.

For example, send this prompt:

```text
Ask two subagents to review the parser and the documentation, then summarise their findings.
```

## Controls

| Control                           | Effect                                                                                                                                                                                                                             |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Ctrl+Alt+S**                    | Open the task panel in TUI mode. Change the key with `shortcut`.                                                                                                                                                                   |
| `/subagents`                      | Open the task panel in TUI mode. In RPC mode, return the first JSON page of tasks.                                                                                                                                                 |
| `/subagents list`                 | Return a JSON page of tasks. The subcommands `show`, `abort`, `jobs`, and `background` show, cancel, list jobs, and move foreground work to the background; see [commands](docs/commands.md).                                      |
| Left click on a task or job card  | In fullscreen mode, open the task's transcript viewer or the job's log viewer instead of expanding the card.                                                                                                                       |
| Left click on the widget          | In fullscreen mode, open the task panel.                                                                                                                                                                                           |
| `subagent` model tool             | Start a task with a short `description` and a detailed `prompt`, or continue a task with `task_id`. A foreground call waits for the result; with `background: true`, the call returns once the child starts. Hidden at `maxDepth`. |
| `subagent_abort` model tool       | Cancel an active task that the session owns, by `task_id`. The task stays resumable. Hidden at `maxDepth`.                                                                                                                         |
| `job` and `job_abort` model tools | Start a shell command in the background, or stop it. Only when `jobs` is `true`; see [background jobs](#background-jobs).                                                                                                          |
| `/working-message`                | Reorder the "Background wait" item among the other working-message items, and save the order. This extension or another extension that uses the working message registers the command.                                             |

The tools are model-only, so codemode scripts cannot call them.

## Usage

Your Pi session is the supervisor. Each task is delegated work with one ID and one Pi session file, the child file, for its whole life. Each run of a task is one child: a separate Pi process in RPC mode, in the same working directory. A new task starts with a fresh conversation, so its prompt must supply the context; a resume continues the task's conversation. Keep parallel edits in different files.

- The model sets `task_id` to resume an inactive task or send input to an active one, `model` and `thinking` to override the selection, `launch_args` to pass more Pi CLI arguments, and `template` to fill in omitted values from a template in the `templates` setting. See [tasks, templates, and launch arguments](docs/tasks.md).
- The child's system prompt tells it that only its final reply returns, so it should be complete on its own. An extension in the child that replaces the whole system prompt removes this instruction.
- Child dialogs appear in the supervisor with a `[subagent: <description>]` prefix. Pi cannot dismiss a forwarded editor dialog when its run ends; close it with **Esc**.
- Top-level launches wait in FIFO order when capacity is full. Nested launches fail at once, so a task never waits for capacity that its ancestors hold.
- Aborting your turn stops running foreground tasks. Tree navigation to another entry, a fork, and a session switch stop all running tasks and jobs. Restored tasks never restart by themselves.
- Only the supervisor that launched a task can resume it, so inactive tasks of a child are read-only.

### Background results

A background task's result arrives by itself; the model should not poll or repeat the work. With `resultDelivery: "turn_end"`, a ready result joins the run after the model's reply and its tool calls, before the next model request; with `"settle"`, it joins after the final reply. `turn_end` puts large results into more requests, which uses more input tokens.

After a normal reply, the supervisor stays busy while its direct background tasks or held jobs run, and each result continues the same run. The TUI working message then shows "Waiting for background results". `/working-message` lists it as "Background wait" (saved as `pi-subagents.waiting` in the top-level `workingMessage.order` setting; see [pi-todo configuration](../pi-todo/README.md#configuration)); run it and save to change its position. New input or **Esc** ends the wait; the tasks continue, and a later result starts a new turn. Commands that need an idle session are blocked during the wait.

When a run ends, its measured usage is added to the supervisor's session totals once, whether or not its result arrives. A session change stops runs without reading their final statistics, so those runs add no usage.

### Background jobs

With `jobs` on, the model can run a build, test run, server, or watcher with `job`. A job runs in the session's working directory with Pi's `shellPath` and `shellCommandPrefix` settings. It has no child, capacity slot, or usage, and there is no limit on the number of jobs. `timeout` is optional, in seconds, at most 2,147,483.

- By default the supervisor does not wait for a job. Its result, with the exit code and the last 2,000 lines or 50 KiB of output, arrives like a task result, or starts a new turn when the supervisor is idle.
- With `hold_run: true`, the job holds the run like a background task. A held server or watcher keeps the run busy until **Esc**, new input, its timeout, or an abort.
- A print or JSON supervisor, or a child, stops its remaining jobs when its run ends, and their results are lost.
- A turn abort does not stop jobs. **Ctrl+D** in the panel, `/subagents abort <job_id>`, the timeout, `/new`, `/resume`, `/reload`, navigation, and exit do.
- On Linux and macOS, a job stop ends the shell's whole process group: SIGTERM, then SIGKILL after 2 seconds.
- If another extension registers `bash`, such as a sandbox, the job tools are hidden with a warning, so that no command bypasses it.

### Task panel

The panel lists task trees and jobs under the "all", "running", "background", and "finished" views; **Tab** and **Shift+Tab** switch views. Rows show the status (`•` running, `◐` background, `✓` completed, `✗` failed, `⊘` cancelled), the model, the elapsed time, and the usage or context. **Enter** opens a read-only transcript or job log viewer, **Ctrl+B** moves a foreground task to the background, **Ctrl+D** aborts, and **Ctrl+O** expands tool calls in the transcript. Navigation, confirm, cancel, and expand follow Pi's `tui.select.*` and `app.tools.expand` keybindings. The panel does not open when `tui.select.cancel` has no key other than **Ctrl+C**.

## Configuration

Put the `ext.pi-subagents` section in Pi's global `~/.pi/agent/settings.json` (or `$PI_CODING_AGENT_DIR/settings.json`), in `.pi/settings.json` in the current directory of a [trusted project](https://pi.dev/docs/latest/security#understand-project-trust), or in both. Valid project values override global values. When a settings file is unreadable or its `ext.pi-subagents` section has an unknown field or an invalid value outside `docs` and `templates`, a warning names the file and that file's whole section is ignored. Run `/reload` after you edit settings, a docs file, or a template file.

Every field is shown with its default, except `docs` and `templates`, which have none. Remove the comments before you copy it, because Pi reads `settings.json` as plain JSON:

```jsonc
{
  "ext.pi-subagents": {
    // Optional. Nesting depth, 0 to 100. 0 disables launches; 2 permits children and grandchildren. Default: 2.
    "maxDepth": 2,
    // Optional. 1 to 100 processes in the whole live task tree, including reserved launches and stopping processes. Default: 8.
    "maxConcurrent": 8,
    // Optional. Launches that may wait for capacity. 0 rejects a launch when capacity is full. Default: 8.
    "maxQueued": 8,
    // Optional. true gives the model the job and job_abort tools, at every depth. Default: false.
    "jobs": false,
    // Optional. When results reach a busy supervisor: "turn_end" or "settle". Default: "turn_end".
    "resultDelivery": "turn_end",
    // Optional. The panel key in Pi key syntax. A modified Esc is invalid. Default: "ctrl+alt+s".
    "shortcut": "ctrl+alt+s",
    // Optional. Markdown files, at most 1 MiB each, appended to the subagent tool description. Relative paths resolve from this settings file. A project list replaces the global list. Default: none.
    "docs": ["prompts/subagent.md"],
    // Optional. Named defaults that a call selects with `template`; see docs/tasks.md#templates. Each entry is a template object or the path of a JSON file with one. Default: none.
    "templates": [
      "templates/reviewer.json",
      {
        // Required. A lowercase letter, then lowercase letters, digits, or hyphens.
        "name": "scout",
        // Required. Tells the model when to use the template.
        "description": "File and symbol discovery, narrow test runs.",
        // Optional. A provider/id model. Default: the call's default.
        "model": "openai/gpt-5-mini",
        // Optional. "off", "minimal", "low", "medium", "high", "xhigh", or "max". Default: the call's default.
        "thinking": "low",
        // Optional. true starts the task in the background. Default: false.
        "background": false,
        // Optional. Pi CLI arguments added after the call's launch_args. The model sees them, apart from a value given as --api-key KEY or --api-key=KEY. At most 32 items of 2,048 characters. Default: none.
        "launchArgs": ["--tools", "read,bash"],
        // Optional. Files appended to the child's system prompt, readable when settings load. Relative paths resolve from the file that holds the template. Default: none.
        "appendSystemPrompts": ["prompts/scout.md"]
      }
    ]
  }
}
```

If the `shortcut` overlaps another extension's claimed key, neither extension gets it, and a warning names the conflict. Use `/subagents` instead, or choose another key. Unreadable `docs` files and invalid templates are left out with a warning. The built-in tool description sets no rule for when to delegate; put such a rule in a `docs` file.

## Side effects

- Children are full Pi sessions, not sandboxes: they have normal tools and permissions and inherit the environment, working directory, and project-trust decision. They load their own configured extensions, and this package through `-e` when Pi reports its path; settings that load another copy of the package make the launch fail. The supervisor's other CLI flags are not forwarded, so a model that only a supervisor flag or SDK code registers is not available to a child.
- Each task keeps one child session file, with a `pi-subagents.marker` entry for each run. The supervisor adds a `pi-subagents.run` and a `pi-subagents.end` entry for each run, and a `pi-subagents.job` and `pi-subagents.job-end` entry for each job. A new task's file is created in the supervisor's session directory, or in the `--session-dir` of its launch arguments. Child files are not deleted, except the file of a child that exited before its run began.
- While a run is live, a `<session_file>.lease/` directory blocks other processes from resuming the task with "Task is running in another process". A crash can leave it behind; the next resume removes it when its processes are dead.
- Each job writes `pi-job-<job_id>.log` in the OS temporary directory, readable only by the owner on Linux and macOS. A log keeps at most 16 MiB, then the newest 8 MiB, behind a JSON header line. Logs of started jobs are not deleted.
- Child model calls incur provider charges, and a hidden `pi-subagents.run` usage entry adds each run's usage to the supervisor's totals.
- A successful compaction adds a hidden reminder of direct task IDs, and of jobs when `jobs` is on.
- Saving in `/working-message` writes the order to the global or trusted project `settings.json` shown in the menu, and keeps other settings.

## Limits

- A model can bypass `maxDepth` by running Pi itself through `bash`.
- Force-kill does not reverse file changes, can bypass child cleanup, and can lose an OAuth token that a child was refreshing.
- After the supervisor is killed with SIGKILL, children stop only when they read stdin EOF, and jobs are not stopped. A process that leaves its job's process group, for example through `setsid`, is never stopped.
- History of a child file over 64 MiB is unavailable, and the task can no longer be resumed. A new task has no history until Pi writes its first message. Editing a child file by hand changes the task's history.
- A resume fails when the child file's working directory differs from the supervisor's.
- The task viewer shows no images.
- A child cache-warming request that completes after the run's final statistics adds usage that the supervisor misses.
- Linux has automated coverage. macOS uses the same process-group path but is unverified. Windows is not supported: `taskkill /T` misses descendants whose parent exited, and an SDK host without a script file finds only `pi.exe` or `pi.com`, not npm's `pi.cmd`.

## Docs

- [Tasks, templates, and launch arguments](docs/tasks.md): input, resume, model selection, `launch_args`, templates, and cancellation.
- [Commands](docs/commands.md): scripting `/subagents` and reading its JSON pages and transcript digests.
- [Test coverage](docs/testing.md): invariants and manual terminal checks, for maintainers.

The text that a background task start returns (`BACKGROUND_STARTED` in `src/tasks/tool.ts`) is adapted from OpenCode's [`task.ts`](https://github.com/anomalyco/opencode/blob/907b3bc518fa48e90e8ec24dd327d13eee71c36c/packages/opencode/src/tool/task.ts) at commit `907b3bc`, under the [MIT License](https://github.com/anomalyco/opencode/blob/907b3bc518fa48e90e8ec24dd327d13eee71c36c/LICENSE), Copyright (c) 2025 opencode.
