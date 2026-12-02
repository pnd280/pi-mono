# [pi-subagents](README.md) development

## Code navigation

Before you change a module's behaviour, read its ADR in the [decision record index](docs/adr/README.md), which says what each ADR decides.

- [index.ts](src/index.ts), then the [session binding](src/binding.ts): how Pi events, tools, and commands reach tasks.
- [`Run`](src/tasks/run.ts) and the ADR 0003 [run lifecycle](docs/adr/0003-keep-task-history-in-child-sessions.md#run-lifecycle): the order of one run (slot, lease, spawn, entries, release).
- [config](src/config.ts) and [templates](src/tasks/templates.ts): template settings and how a call uses a template.
- [`Tasks`](src/tasks/registry.ts) and [records](src/tasks/records.ts): task claims, records, launches, and resumes.
- [`Route`](src/tasks/route.ts): input, cancellation, and promotion, including for descendants.
- [`TaskTree`](src/tasks/tree.ts): which descendants the task tree shows and their order.
- [`Capacity`](src/tasks/capacity.ts), [`Relay`](src/coordination/relay.ts), and the [protocol](src/coordination/protocol.ts): capacity slots and messages between supervisors.
- [`ChildRun`](src/child/run.ts), [`ChildConnection`](src/child/connection.ts), [platform](src/child/platform.ts), and [stop failures](src/child/stop-failures.ts): child spawn, RPC requests, and process-tree stops.
- [`RunReader`](src/history/reader.ts), [`WriterLease`](src/history/lease.ts), and [sessions](src/history/sessions.ts): child-file reads, the writer lease, and resume points.
- [`ResultSource`](src/background-result.ts) and the [late-usage patch](src/late-usage.ts): [background result](GLOSSARY.md#results) content and late usage.
- [`Delivery`](src/delivery.ts), [ADR 0001](docs/adr/0001-hold-run-for-background-results.md), and [ADR 0006](docs/adr/0006-deliver-background-results-at-turn-end.md): when background results arrive.
- [Jobs](src/jobs/registry.ts), [tools](src/jobs/tool.ts), [ADR 0005](docs/adr/0005-background-jobs.md), [ADR 0007](docs/adr/0007-own-job-processes-and-bound-logs.md), and [ADR 0008](docs/adr/0008-hold-run-for-marked-jobs.md): [jobs](GLOSSARY.md#tasks-and-processes).
- [details](src/details.ts), [result](src/result.ts), [card renderers](src/tasks/render.ts), and the consumers under [Boundaries](#boundaries): tool details, cards, and result text.
- [tool](src/tasks/tool.ts) and the [child prompt](src/child/prompt.ts): the `subagent` guidance and a child's result instructions.
- [`Panels`](src/task-panel/panels.ts), [`TaskPanel`](src/task-panel/panel.ts), and the [widget](src/widget.ts): the task panel, viewers, and widget.

## Boundaries

- Talk to [children](GLOSSARY.md#tasks-and-processes) through `ChildConnection`. Pi's `RpcClient` stays out: it cannot answer child dialogs or stop process trees, and its environment merging breaks fixture isolation.
- `ChildRun` spawns Pi, owns the RPC connection and timers, and stops the process tree directly, without a transport port. See [ADR 0004](docs/adr/0004-no-child-transport-seam.md).
- [index.ts](src/index.ts) only maps Pi events, tools, and commands to the [session binding](GLOSSARY.md#tasks-and-processes). Tools and commands get the current binding at each use and keep no reference. Views belong to one binding and are disposed with it.
- Register the tools and the open-event listener in the extension factory. A later registration sets only the session's docs, template list, delivery text, and `hidden` or `model-only` exposure, and runs only when one of them changed since the last registration. The [registration contracts](docs/pi-compatibility.md#extension-ui-and-registration) give the `--tools` reasons.
- Add a child's [result instructions](docs/children.md#result-instructions) only through the [prompt part](../../libs/src/prompt-parts/README.md) at rank `300`, which keeps the text that Pi and earlier handlers append. Never force `systemPrompt`.
- Claim the panel shortcut through the lifecycle startup arrival ([shortcut claims](../../libs/src/lifecycle/phases.md#shortcut-claims)), not `registerShortcut`.
- Stop new work in the lifecycle shutdown revoke, through `SessionBinding.revoke`, and stop processes only in its cleanup. For the order against other extensions, see the [shutdown phase](../../libs/src/lifecycle/phases.md#shutdown-phase) and its [version-mismatch limit](../../libs/src/lifecycle/phases.md#version-mismatch).
- Hold [capacity](GLOSSARY.md#tasks-and-processes) until a child exits, including during forced shutdown. After a forced stop, also hold it until the child's process group is gone or the failure is reported. Claim inactive tasks before waiting for capacity to prevent concurrent resumes.
- The [tool-display adapter](../pi-tool-display/src/adapters/pi-subagents/README.md) validates tool details and job results with the `pi-subagents/details` [contract](src/details.ts), which imports only Zod. Both packages use the [task envelope](../../utils/src/task-envelope.ts) for result text.
