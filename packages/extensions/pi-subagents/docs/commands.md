# Commands

[pi-subagents](../README.md)

`/subagents` lists, inspects, and controls tasks and jobs. In TUI and RPC modes, each subcommand produces one JSON notification outside model context; print and JSON modes show none. RPC clients send the commands through `prompt`, also while the supervisor works. Errors return `{ "error": "…" }`. The JSON contains no raw terminal controls, but its escapes keep tabs and escape characters, so sanitise parsed values before you print them to a terminal.

| Command                                                      | Result                                                                                                                 |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `/subagents`                                                 | The task panel in TUI mode; the first task page in RPC mode.                                                           |
| `/subagents list [--offset <n>] [--limit <n>]`               | A page of tasks in depth-first launch order.                                                                           |
| `/subagents show <task_id> [--since <cursor>] [--limit <n>]` | A transcript digest of the task's latest run, with its outcome and usage.                                              |
| `/subagents show <task_id> --last`                           | The run's outcome and the latest assistant message with text, with its entry cursor.                                   |
| `/subagents abort <task_id>`                                 | Cancel an active task.                                                                                                 |
| `/subagents jobs [--offset <n>] [--limit <n>]`               | A page of the session's jobs, in start order.                                                                          |
| `/subagents show <job_id>`                                   | The job's state and the end of its log.                                                                                |
| `/subagents abort <job_id>`                                  | Stop an active job; its `cancelled` result is delivered.                                                               |
| `/subagents background [task_id]`                            | Move a foreground task to the background. Without an ID, move all direct foreground tasks of the top-level supervisor. |

## Pages

`list` returns `{ tasks, total, offset, next_offset }` and `jobs` returns `{ jobs, total, offset, next_offset }`. `--offset` defaults to 0, and `--limit` defaults to 20 and accepts 1 to 100. Follow `next_offset` until it is `null`, and restart at 0 if the list changes. A page fits 50 KiB and can hold fewer items than requested; strings of an item too large on its own are cut and end with `[Text truncated]`.

- A task item's `usage` adds all its runs, including its descendants' usage, so add only the items whose `parent_task_id` is `null` for a total.
- `run_id`, `description`, `model`, `thinking`, `requested_model`, `requested_thinking`, `requested_launch_args`, `background`, `started_at`, `ended_at`, `state`, `outcome`, and `error` describe the latest run on the current branch. `state` is `active` or `inactive`; `outcome` is `completed`, `failed`, `cancelled`, or `null` while active. The `requested_` fields are what a resume reuses.
- `context` and `cache_hit` are the latest known values and can come from an earlier run. `session_file` is the child file.
- A job item has `job_id`, `description`, `command`, `state`, `outcome`, `exit_code`, `started_at`, `ended_at`, and `log_file`. `exit_code` is `null` while active and after a timeout, cancellation, or start failure.

`show <job_id>` returns `{ job_id, state, outcome, exit_code, log_file, text }`. `text` is the end of the log, at most 2,000 lines, starting with an `[Earlier output omitted]` line when output was cut, and `null` when the log cannot be read.

## Transcript digests

`show <task_id>` returns user text, assistant text, and tool summaries such as `read ×2, bash ×1` from the child file's full branch up to the run, including entries that compaction removed from context. Thinking, tool arguments, and tool outputs are left out.

- Without `--since`, the digest holds the latest items and `omitted`, the count of earlier ones. With `--since <cursor>`, it holds the items after that entry and `more`; pass the returned `cursor` to read on. An unknown cursor is an error.
- `--limit` accepts 1 to 100 and defaults to 20. Items are cut at 2,000 bytes and end with `[Text truncated]`.
- `usage` totals the child's branch, including descendants.
- `--last` returns `{ task_id, state, outcome, error, cursor, text }` from the active context. It skips assistant messages without text, such as tool-only replies; `cursor` and `text` are `null` when none exists.
