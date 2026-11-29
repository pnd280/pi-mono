# Child processes

[pi-subagents](../README.md) · [Glossary](../GLOSSARY.md)

Each [task](../GLOSSARY.md#tasks-and-processes) run starts a [child](../GLOSSARY.md#tasks-and-processes): a separate Pi process in RPC mode. A child is a full Pi session, not a sandbox. A new task starts with a fresh conversation, so its `prompt` must supply the context that it needs; a resume continues the task's conversation.

## What a child inherits

- Children have normal Pi tools and permissions. A research prompt does not make a child read-only, and there is no workspace isolation.
- Children inherit the environment, working directory, and project-trust decision.
- Children load their own configured extensions and tools. When Pi reports an absolute source path for this package, children also load it through `-e`; otherwise, their settings must load it.
- A child whose settings load another copy of the package fails to launch.
- Other supervisor CLI flags, including the supervisor's own `-e`, `--tools`, `--session-dir`, and `--no-session`, are not forwarded. By default, children use the supervisor's agent directory: Pi applies a supervisor's `--agent-dir` by setting `PI_CODING_AGENT_DIR`, which children inherit. An `--agent-dir` in a child's [launch arguments](tasks.md#launch-arguments) replaces it for that child.
- A child gets the selected [launch arguments](tasks.md#launch-arguments), with those of its [template](tasks.md#what-a-call-receives), before the flags that the extension sets.

Because a child loads its own extensions, a model that an extension registers is available to it only under the conditions in [model and thinking](tasks.md#model-and-thinking).

## Result instructions

The supervisor receives the final reply of the current run. If [active input](tasks.md#send-input-or-resume) continues that run, the result also keeps the earlier replies from that run. If the final reply exceeds the output limit and Pi cannot recover it, the run fails and reports any partial text from that reply. Each child's system prompt therefore tells the child this, and asks for a final reply that is complete on its own. The [child prompt](../src/child/prompt.ts) holds the exact text.

- The instructions follow the text from Pi and `--append-system-prompt`, and the [pi-model-prompt](../../pi-model-prompt/README.md) and [pi-profiles](../../pi-profiles/README.md) prompts.
- The top-level supervisor's system prompt does not get them.
- An extension in the child that replaces the whole system prompt also removes them.

## Dialogs

Child dialogs appear in the supervisor with a `[subagent: <description>]` prefix. RPC clients answer them using Pi's [extension UI protocol](https://pi.dev/docs/latest/rpc-extension-ui).

- The supervisor shows dialog text without terminal control sequences, and cut to 2,000 lines or 50 KB.
- An editor dialog that you submit without changes returns the child's own prefill, not the shown text. Whitespace changes that the editor makes, such as expanded tabs and trimmed ends, count as no change.
- When a run is cancelled or ends, the TUI dismisses its open selection, confirmation, and input dialogs. In RPC mode, Pi cancels those requests internally and ignores later answers. RPC clients receive no dismissal event. If the child still accepts replies, the request resolves as cancelled, or as false for confirmation.
- Pi cannot dismiss a forwarded editor. Press **Escape** to close it in the TUI, or use your RPC client's controls. If you submit after cancellation, the extension discards the edit and sends a cancellation if the child still accepts replies.

## Limits

- A model can bypass extension depth limits by running Pi itself through `bash`.
- When a Node or Bun SDK host has no script file, children start with the `pi` command and without a shell. On Windows, this finds only a `pi.com` or `pi.exe`, not npm's `pi.cmd` shim.
- For how children stop and what a forced stop can leave behind, see [process shutdown](shutdown.md).
