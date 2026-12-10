# Subagent tool docs

[pi-subagents](../README.md) · [Glossary](../GLOSSARY.md)

Use the [`docs`](../README.md#configuration) setting to tell the model how to use the `subagent` tool, for example when to delegate or what each prompt must contain. The text goes into the tool's description, so it accompanies the current tool declaration.

The [built-in description](../src/tasks/tool.ts) states how tasks work and how to write a prompt. It sets no rule for when to delegate. The workspace's [delegation file](../../../../.resources/pi-subagents/delegation.md) is an example of such a rule.

The text that a background task start returns, which tells the model not to poll for the task or repeat its work, is adapted from OpenCode's [`task.ts`](https://github.com/anomalyco/opencode/blob/907b3bc518fa48e90e8ec24dd327d13eee71c36c/packages/opencode/src/tool/task.ts) at commit `907b3bc`, under the [MIT License](https://github.com/anomalyco/opencode/blob/907b3bc518fa48e90e8ec24dd327d13eee71c36c/LICENSE), Copyright (c) 2025 opencode.

- When another extension defers the tool and loads it later, the docs arrive with the tool.
- When the tool is hidden, for example at `maxDepth`, the current tools have no docs.
- Hiding or replacing the tool does not erase descriptions already recorded in conversation history.
- `subagent_abort` gets no docs.

## How files are read

- A leading `~` expands to the home directory. Other relative paths resolve against the directory of the settings file that lists them.
- Each file is trimmed. The files follow the built-in description and the [template list](tasks.md#templates) in list order, separated by a blank line.
- Each file must be a regular file of at most 1 MiB. Run `/reload` after you edit one.
- A trusted project's `docs` replaces the global list, and an empty array removes the docs.

A file that cannot be read is left out, and the other files still apply. An invalid `docs` value is ignored for its settings file. Both problems produce warnings when settings load: Pi notifications in TUI and RPC sessions, and stderr lines in print and JSON sessions.
