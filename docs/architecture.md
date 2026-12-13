# Workspace architecture

[Workspace overview](../README.md)

Pi provides the agent runtime, tool execution, sessions, and terminal UI. This workspace adds extensions that register tools, commands, event handlers, and presentation behaviour in that host.

## Package layers

| Area                                              | Responsibility                                                             |
| ------------------------------------------------- | -------------------------------------------------------------------------- |
| [`packages/extensions/`](../README.md#extensions) | Feature packages with their own Pi integration and domain policy.          |
| [`packages/libs/`](../packages/libs/README.md)    | Shared stateful services, I/O, lifecycle coordination, and TUI components. |
| [`packages/utils/`](../packages/utils/README.md)  | Pure parsing, formatting, and transformation helpers.                      |

Extensions use libs and utils; libs can use utils. Neither shared package depends on extensions, and utils does not depend on libs. The [boundary checks](../vite.config.ts) enforce these directions.

## Cross-package contracts

A package's `exports` in its `package.json` is the complete list of what other packages may import from it. An extension that another one imports owns the schema and vocabulary of what it exports; the consumer owns only its own use of them.

- pi-tool-display renders the tool results and messages of pi-nested-instructions, pi-profiles, pi-read, pi-smart-compact, pi-subagents, and pi-todo, and validates their details with the producer's exported schemas. It returns task and job actions to pi-subagents, which checks ownership and runs them.
- pi-subagents adds to the counters of pi-agent-summary, which validates them and saves them with the run's summary.
- pi-subagents and pi-tool-display share the task and job result framing in `@pi-mono/utils/task-envelope`, and remove the framing only when the result metadata matches.
