# [pi-subagents](README.md) development

Start at [index.ts](src/index.ts) and the [session binding](src/binding.ts). The ADRs in [docs/adr](docs/adr) hold the reasons behind history, delivery, jobs, and process stops; read the one for the area that you change.

## Boundaries

- Talk to children through `ChildConnection`. Pi's `RpcClient` cannot answer child dialogs or stop process trees, and its environment merging breaks fixture isolation.
- [index.ts](src/index.ts) only maps Pi events, tools, and commands to the session binding. Tools and commands get the current binding at each use and keep no reference.
- Register the tools in the extension factory. Register again only when the docs, template list, delivery text, or exposure changed: with a `--tools` list, every registration reactivates the listed tools.
- Add a child's result instructions only through its [prompt part](src/child/prompt.ts). Never force `systemPrompt`.
- Claim the panel shortcut through the lifecycle startup arrival, not `registerShortcut`. Stop new work in the lifecycle shutdown revoke and stop processes only in its cleanup.
- Hold a capacity slot until the child's exit and any forced stop end, also during forced shutdown. Claim an inactive task before waiting for capacity.
- No `agent_settled` handler may wait for a coordination reply: Pi defers prompts until those handlers finish.
- [contract.ts](src/contract.ts) is what pi-tool-display imports: keep it and its imports free of I/O, registration, and Pi runtime code.
- E2e tests hold windows with barrier files in `work/`, never sleeps, and read the depth from `processDepth`, because the depth variable is removed at load.

## Private Pi behaviour

Nothing checks these copies of Pi internals; recheck each on a Pi update.

- `takeAgentDirs` in [tool-schema.ts](src/tasks/tool-schema.ts) mirrors `takeAgentDirArg` in Pi's `dist/cli/agent-dir-arg.js`.
- `VALUE_FLAGS` lists every Pi flag that requires the next argument in Pi's `dist/cli/args.js` (`args[++i]`, or `i++` after a check), apart from flags that `checkLaunchArgs` refuses.
- `options` reads the value of every other `--flag` by Pi's rule for a flag that it does not know, in `dist/cli/args.js`: `--flag=value`, or the next argument unless that starts with `-` or `@`.
- `maskSecrets` hides only the value of `--api-key`, the one Pi flag that carries a secret.
- `createSession` in [session-file.ts](src/history/session-file.ts) relies on Pi keeping the `parentSession` of a header-only file that `--session` opens (`_setSessionFile` in Pi's `dist/core/session-manager.js`). It reads `--session-dir` as Pi does: the last value counts (`dist/cli/args.js`), and an empty one counts as none (`dist/main.js`).
- `REMOTE_SOURCE` mirrors the prefixes that Pi's private `DefaultPackageManager.parseSource` reads as remote sources.
- `STOP_REASONS` in [run.ts](src/child/run.ts) must equal pi-ai's `StopReason`; another value fails the run.
- [rpc-records.ts](src/child/rpc-records.ts) and [entry-schema.ts](src/history/entry-schema.ts) mirror Pi's RPC records and session entries, which Pi exports no schema for. Do not substitute Pi's permissive `parseSessionEntries` or `SessionManager.open`.
- `editorText` in [dialogs.ts](src/child/dialogs.ts) copies the interactive editor's whitespace changes to detect an unchanged prefill.
- The `--last` digest skips the empty message that Pi saves after an abort during a tool call, and the thinking that it saves after an abort while thinking.
