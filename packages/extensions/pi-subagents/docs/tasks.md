# Tasks, templates, and launch arguments

[pi-subagents](../README.md)

A task keeps its ID for its whole life. The supervisor's model uses that ID to send input to a running task, resume a finished one, or cancel one whose result it no longer needs. IDs appear in tool results and `/subagents list`.

## Send input or resume

Set `task_id` in a `subagent` call to continue a task. An inactive task resumes in a new run; an active task receives the input and the call returns at once.

- `delivery: "follow_up"` (the default) adds input after the current work; `delivery: "steer"` delivers it before the next model request. A launch or resume ignores `delivery` and warns when the call sets it.
- Input to an active task uses only `prompt` and `delivery`, and warns about any `model`, `thinking`, `background`, `launch_args`, or `template` that it ignored. The call must still pass the launch-argument and template checks below.
- When input continues a run after a final reply, the result contains that reply before the later ones.
- A resume continues the task's latest run on the supervisor's current branch, in the same child file. Later runs and unanswered messages are not part of its context. Tool calls that a killed child left without a result are not replayed; the call's result and a notification warn about them instead.
- Only the supervisor that launched a task can resume it. Input to an active task of a child is routed through that child.
- A resume does not repeat `background`; set it again, or use a template that sets it.

## Model and thinking

An omitted `model` or `thinking` takes the template's value, then, for a new task, the supervisor's current selection. On resume, each value that neither the call nor its template sets repeats what the task's latest run requested.

- A model override is `provider/id`. Pi also accepts part of an ID or name and picks a match by rules that a Pi update can change, so give the full ID for a stable choice.
- A model that an extension registers, such as a [virtual model](https://pi.dev/docs/latest/virtual-models), is available only when the child loads that extension, through its settings or `-e <path>` in `launch_args`. Without it, an unknown provider fails the launch, and an ID under a known provider is sent to that provider as an unlisted model.
- Pi raises a thinking level that the model does not support to the next supported level, or to its highest one.
- The panel shows the requested selection while queued, then the child's resolved model and level.

## Launch arguments

`launch_args` is an array of up to 32 Pi CLI arguments of up to 2,048 characters each. They come after the arguments that start Pi and before the flags that the extension sets (`--mode`, `--model`, `--thinking`, `--approve` or `--no-approve`, `--extension`, `--session`), so the extension's flag wins for a flag that Pi reads once. On resume, an omitted `launch_args` repeats the latest run's value, an array replaces it, and `[]` removes it; a call with a template always replaces it.

A call fails before it starts a task when `launch_args` contains:

- A flag that another parameter owns, also as `--flag=value`: `--model` and `--provider` (`model`), `--thinking` (`thinking`), or `--session`, `--session-id`, `--no-session`, `--fork`, `-c`, `--continue`, `-r`, and `--resume` (`task_id`).
- `--mode`, also as `--mode=value`, because a child always runs in RPC mode.
- `--`, because Pi would read every later argument, including the extension's project-trust flag, as a message.
- An `--agent-dir` without a directory, or a last argument that is a flag that takes a value, such as `-e`. A `model` of `--agent-dir` fails too.

Pi takes out every `--agent-dir` and the item after it before it parses the rest, and uses the last one. Other arguments are not checked: Pi rejects an unknown option and the launch fails, and a flag that makes Pi exit, such as `--help`, fails the task when the child exits. Nothing expands `$VAR`, because the child starts without a shell.

## Templates

A template fills in the launch values that a call leaves out. Set `template` to the name of an entry in the [`templates`](../README.md#configuration) setting. The `subagent` description lists each template's name, description, `model`, `thinking`, and `background`. The task label becomes `[name] description`.

- Each entry is a template object, or the path of a UTF-8 JSON file of at most 1 MiB that holds one. A leading `~` expands to the home directory, and a relative path resolves from the settings file.
- Global and trusted project templates combine. A project template replaces a global template of the same name completely. In one file, a later entry replaces an earlier one with a warning.
- A template is left out with a warning when its file cannot be read or parsed, when it has an unknown field or an invalid value, when its `launchArgs` fail the checks above or contain `--system-prompt` or `--append-system-prompt`, or when a prompt file cannot be read. Pi would read those two flags' values from a project file of that name; use `appendSystemPrompts`.
- In `launchArgs`, the values of `--agent-dir`, `--extension`, `-e`, `--skill`, `--prompt-template`, and `--theme` resolve like template paths when settings load, so a global template never reads them from the project. A `file://` URL, and an `-e` value that starts with `builtin:`, `npm:`, `git:`, `http://`, `https://`, or `ssh://`, stay unchanged.
- On Windows, template, prompt, `launchArgs`, and `docs` paths convert Git Bash, MSYS, Cygwin, and WSL drive paths such as `/c/x` to `C:\x`, as Pi does.
- The child's arguments are the call's `launch_args`, then the template's `launchArgs`, then an `--append-system-prompt <path>` pair for each prompt file. Pi reads prompt files when each child starts, so editing one needs no `/reload`.
- A nested child reads the same settings with the supervisor's trust decision, unless its arguments set `--agent-dir`.

A call fails before it starts a task when the name is unknown (the error lists the valid names), or when the call and the template both set one of the single-value flags `--agent-dir`, `--api-key`, `--name`, `--session-dir`, `--models`, `--tools`, `--exclude-tools`, `--export`, `--use-theme`, or `--tui-mode`, or their short forms.

## Cancel a task

The model calls `subagent_abort` with a `task_id` when an active owned task's result is no longer needed, also for a task of its child. The call returns a confirmation, and the model receives no separate `cancelled` result. If the task already finished, the call reports it inactive and keeps its result. If the forced stop of its processes fails, the call reports that error.

With [pi-agent-summary](../../pi-agent-summary/README.md), the run summary shows `delegated N tasks`: one for each call that starts a run, new or resumed.
