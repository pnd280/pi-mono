# Pi API references

[Pi API contracts](pi-apis.md)

Check Pi contracts against the installed documentation below, which matches the workspace's Pi version. When the installed CLI has a different version, also check the documentation and examples shipped with that CLI for its behaviour.

- [Main documentation](../../node_modules/@earendil-works/pi-coding-agent/README.md): host overview.
- [Extensions](../../node_modules/@earendil-works/pi-coding-agent/docs/extensions.md) and [extension examples](../../node_modules/@earendil-works/pi-coding-agent/examples/extensions/): registering tools, commands, or lifecycle handlers.
- [TUI components](../../node_modules/@earendil-works/pi-coding-agent/docs/tui.md): building terminal views.
- [Themes](../../node_modules/@earendil-works/pi-coding-agent/docs/themes.md): applying theme tokens.
- [Skills](../../node_modules/@earendil-works/pi-coding-agent/docs/skills.md): discovering or expanding skills.
- [Prompt templates](../../node_modules/@earendil-works/pi-coding-agent/docs/prompt-templates.md): expanding prompt templates.
- [Keybindings](../../node_modules/@earendil-works/pi-coding-agent/docs/keybindings.md): resolving keyboard controls.
- [SDK integration](../../node_modules/@earendil-works/pi-coding-agent/docs/sdk.md) and [SDK examples](../../node_modules/@earendil-works/pi-coding-agent/examples/sdk/): creating sessions programmatically.
- [Custom providers](../../node_modules/@earendil-works/pi-coding-agent/docs/custom-provider.md): registering a provider.
- [Adding models](../../node_modules/@earendil-works/pi-coding-agent/docs/models.md): configuring model definitions.
- [Packages](../../node_modules/@earendil-works/pi-coding-agent/docs/packages.md): editing manifests or host dependencies.
- [Environment variables](../../node_modules/@earendil-works/pi-coding-agent/docs/environment-variables.md): configuring Pi through the environment.
- [MCP servers](../../node_modules/@earendil-works/pi-coding-agent/docs/mcp.md): connecting MCP tools.
- [RPC mode](../../node_modules/@earendil-works/pi-coding-agent/docs/rpc.md) and [RPC commands](../../node_modules/@earendil-works/pi-coding-agent/docs/rpc-commands.md): driving Pi as an RPC subprocess.
- [RPC extension UI](../../node_modules/@earendil-works/pi-coding-agent/docs/rpc-extension-ui.md): forwarding extension UI over RPC.
- [Session file format](../../node_modules/@earendil-works/pi-coding-agent/docs/session-format.md): reading session entries, branches, or leaves.
- [Extension types](../../node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/types.d.ts) and [pi-ai types](../../node_modules/@earendil-works/pi-ai/dist/types.d.ts): fields that the Markdown docs omit.
- [Compiled core](../../node_modules/@earendil-works/pi-coding-agent/dist/core/): runtime order that neither docs nor types state, as described below.

Follow links in installed documentation to the contracts that the change needs, and resolve them relative to that document, not the workspace root. The Markdown docs omit some contract details, such as the grammar configuration of `ToolDefinition.constrainedSampling`, so read the type declarations before you state that Pi lacks a capability.

In the compiled core, `extensions/runner.js` emits events in load order and ends a `session_before_*` event at the first cancel. `agent-session.js` and `agent-session-runtime.js` run prompts, commands, and session changes. Search the workspace copy, such as `dist/core/` and `dist/modes/`, not `dist/bundle/` or the global CLI: the bundle puts whole modules on single lines, and the global CLI can have another Pi version.

A runtime claim from compiled code names the file and line that you read.

## Linking Pi documentation

Only agent docs (`AGENTS.md` and `docs/agents/`) link the installed copies under `node_modules`, which match the workspace's Pi version. Docs for people, such as READMEs and user guides, link the published pages at `https://pi.dev/docs/latest/<page>`, because `node_modules` doesn't exist on GitHub or before setup.

Published `latest` pages can describe a newer Pi version than the workspace pins. Check the installed references before applying a published API contract to this checkout.
