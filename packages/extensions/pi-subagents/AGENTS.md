# [pi-subagents](README.md) development

## Code navigation

Start at [index.ts](src/index.ts) and the [session binding](src/binding.ts). Before you change a module's behaviour, read its ADR in the [decision record index](docs/adr/README.md), which says what each ADR decides.

## Boundaries

- Talk to [children](GLOSSARY.md#tasks-and-processes) through `ChildConnection`. Pi's `RpcClient` stays out: it cannot answer child dialogs or stop process trees, and its environment merging breaks fixture isolation.
- [index.ts](src/index.ts) only maps Pi events, tools, and commands to the [session binding](GLOSSARY.md#tasks-and-processes). Tools and commands get the current binding at each use and keep no reference. Views belong to one binding and are disposed with it.
- Register the tools and the open-event listener in the extension factory. A later registration sets only the session's docs, template list, delivery text, and `hidden` or `model-only` exposure, and runs only when one of them changed since the last registration. The [registration contracts](docs/pi-compatibility.md#extension-ui-and-registration) give the `--tools` reasons.
- Add a child's [result instructions](docs/children.md#result-instructions) only through the [prompt part](../../libs/src/prompt-parts/index.ts) at rank `300`, which keeps the text that Pi and earlier handlers append. Never force `systemPrompt`.
- Claim the panel shortcut through the lifecycle startup arrival ([shortcut claims](../../libs/src/lifecycle/coordinator.ts)), not `registerShortcut`.
- Stop new work in the lifecycle shutdown revoke, through `SessionBinding.revoke`, and stop processes only in its cleanup. For the order against other extensions, see the [lifecycle coordinator](../../libs/src/lifecycle/coordinator.ts).
- Hold [capacity](GLOSSARY.md#tasks-and-processes) until a child exits, including during forced shutdown. After a forced stop, also hold it until the child's process group is gone or the failure is reported. Claim inactive tasks before waiting for capacity to prevent concurrent resumes.
- The [tool-display adapter](../pi-tool-display/src/adapters/pi-subagents/README.md) validates tool details and job results with the `pi-subagents/details` [contract](src/details.ts), which imports only Zod. Both packages use the [task envelope](../../utils/src/task-envelope.ts) for result text.
