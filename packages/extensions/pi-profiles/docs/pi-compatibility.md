# Pi compatibility for maintainers

[pi-profiles](../README.md)

> Last verified against Pi 1.10.0 by source review, package checks, offline host tests, an offline Pi SDK probe with Pi's MCP and codemode extensions and a local stdio MCP server that never answers, and offline regular and fullscreen tmux runs of the installed CLI. The tmux runs covered the `--profile` label in the editor's top border, **Alt+I** cycling through both profiles and no profile with a notification each, the label next to Pi's working status during a run, and the refusal warning for **Alt+I** during a run. Not covered: live providers; real MCP servers and external MCP adapters; the other manual checks, including the menus, MCP presets, notices, and an earlier editor with a hyperlink in its border; and a physical terminal.

## Checklist

### Switching

The [adapter](../src/index.ts) relies on these contracts.

- [ ] `ctx.modelRegistry.find()` resolves exact provider and model IDs.
- [ ] `ctx.modelRegistry.hasConfiguredAuth()` and `pi.setModel()` report a provider without configured credentials.
- [ ] `pi.setModel()` checks the credentials again (`checkAuth()`) and throws before it changes the model.
- [ ] `ctx.modelRegistry.hasConfiguredAuth()` reads Pi's availability snapshot. The later `checkAuth()` can resolve a stored key command without refreshing a stored OAuth login.
- [ ] Pi awaits `before_agent_start` handlers before it reads the model for a request (`_prepareRun()` in `agent-session.js`).
- [ ] Pi places a `before_agent_start` handler's returned `message` after the run's starting message (`_prepareRun()` in `agent-session.js`), and saves it as a `custom_message` entry when it handles `message_end`, before the model responds.
- [ ] Pi saves a `custom` draft that a `turn_end` handler returns after the turn's assistant message (`_dispatchTurnEndBoundary()` in `agent-session.js`).
- [ ] `/tree` to a `user` or `custom_message` entry moves the leaf to its parent, including when the selected entry is the current leaf (`navigateTree()` in `agent-session.js`).
- [ ] `/fork` from a `user` entry starts the new branch at that entry's parent (`fork()` in `agent-session-runtime.js`).
- [ ] Pi awaits `session_shutdown` handlers before it ends a session.
- [ ] `pi.setModel()` applies the thinking level that settings set for the model, or the default level, or else keeps the current level.
- [ ] `pi.setThinkingLevel()` raises a level that the model does not support to the nearest higher supported level, or else the nearest lower one (`clampThinkingLevel` in pi-ai `dist/models.js`).
- [ ] Extension commands and shortcuts still run while the agent streams, and `ctx.isIdle()` is `false` then.
- [ ] `ctx.mode` is `"tui"` only in the interactive terminal.

Each awaited handler lets the extension wait for a switch in progress. The extension sets the profile's thinking level after the model, because `pi.setModel()` changes the level.

### MCP servers

The [adapter](../src/index.ts) relies on these contracts.

- [ ] `pi.registerMcpServer()` validates the name and the entry, and throws for an invalid entry, a name that another extension registered, or a name that differs from a registered one only in `-` and `_` (`registerMcpServer` in `core/extensions/loader.js`).
- [ ] Pi loads the extension again for each session and on `/reload`, and drops the registrations of the previous load.
- [ ] A server in `mcp.json` takes precedence over a registered server whose name is the same, or differs only in `-` and `_` (`registeredServers` in `extensions/mcp/index.js`).
- [ ] `pi.unregisterMcpServer()` removes the registration at once, so a server whose name differs only in `-` and `_` can register next.
- [ ] Server namespaces are `mcp__<server>` with `-` replaced by `_` (`mcpNamespace` in `naming.js` in pi-mcp).
- [ ] Pi's MCP extension lists an enabled server configured with `codemode` or `deferred` exposure in `pi.getPendingNamespaces()` during its first connection attempt, and during a reconnect only while none of its tools is registered (`declarePending` and `declarePendingReconnect` in `extensions/mcp/index.js`).
- [ ] A pending entry clears when its connection attempt settles, also after the server is unregistered, unless a later declaration of the namespace replaced it (`registerPendingNamespace` in `core/extensions/loader.js`).

The extension unregisters a profile server before it registers the MCP preset server that replaces it in the same namespace. The [presets](../src/presets.ts) module repeats the namespace rule, because pi-mcp is not a dependency.

### Prompt and lifecycle coordinators

The extension adds its prompt part and holds each switch. The libs [prompt-parts](../../../libs/src/prompt-parts/index.ts) coordinator owns the `before_agent_start` append checks. The libs [lifecycle](../../../libs/src/lifecycle/index.ts) coordinator owns the checks of the startup commit, the shortcut claim, and the shutdown revoke.

### Restoration

The [adapter](../src/index.ts) and the [selection](../src/selection.ts) module rely on these contracts.

- [ ] On `/reload`, Pi restores neither the model nor the thinking level from the branch.
- [ ] `/tree` restores neither the model nor the thinking level (`navigateTree` in `agent-session.js`).
- [ ] On resume and `/fork`, Pi restores the model and thinking level from `model_change` and `thinking_level_change` entries, which `setModel()` and `setThinkingLevel()` append.
- [ ] When a run starts on a branch that has a `thinking_level_change` entry whose level, clamped to the current model, differs from the current level, Pi appends an entry with the current level (`_recordThinkingLevel` in `agent-session.js`).
- [ ] `pi.appendEntry()` entries appear in `getBranch()` as `custom` entries and are not sent to the model.

The extension's restoration rules are in [internals](internals.md#selection); what users see is in [sessions](sessions.md#restoration).

### Lifecycle

- [ ] `session_start` fires on startup, `/reload`, `/new`, `/resume`, and `/fork`.
- [ ] In `session_start`, `ctx.cwd` is the directory whose `.pi/settings.json` Pi reads as project settings.
- [ ] The first session of a run has the reason `"startup"`, also with `--continue`, `--resume`, `--session`, and `--fork` (`createRuntime` in `main.js`).
- [ ] `pi.getFlag()` returns the `--profile` and `--mcp-presets` values in `session_start` of every session in the run, also after `/new` and `/reload` (`extensionFlagValues` in `main.js`, `flagValues` in `reload()`).
- [ ] `pi --help` lists the `--profile` and `--mcp-presets` options.
- [ ] No built-in Pi action uses **Alt+I**, the default shortcut.

### Menu

The [menu](../src/menu.ts) relies on this contract. The libs package owns the Pi checks of the shared [browser host](../../../libs/src/tui/open-browser/index.ts).

- [ ] When Pi ends or replaces a session, `session_shutdown` closes the terminal menu and settles unanswered RPC selections without applying a switch or toggle.

### Footer status

The [adapter](../src/index.ts) shows the active MCP presets with these contracts.

- [ ] `ctx.ui.setStatus(key, text)` shows the text in the interactive terminal's footer, and `ctx.ui.setStatus(key, undefined)` removes it.
- [ ] `ctx.ui.theme.fg("dim", text)` returns the text in the theme's dim colour in the interactive terminal.

The extension sets the status only when `ctx.mode` is `"tui"`, because the status targets the interactive footer and SDK hosts can leave `ctx.ui.theme` uninitialised. The status key stays in the extension's `pi-profiles.` namespace, so it does not replace another extension's status and stays stable for the placement that [MCP presets](mcp.md#mcp-presets) describes.

### Editor

The [adapter](../src/index.ts) and the [label](../src/editor-label.ts) rely on these contracts.

- [ ] Pi clears the editor factory before `session_start`.
- [ ] `ctx.ui.getEditorComponent()` returns the factory of an earlier extension.
- [ ] `ctx.ui.setEditorComponent()` calls the factory at once, and copies Pi's handlers, border colour, and padding to the editor that it returns (`setCustomEditorComponent` in `interactive-mode.js`).
- [ ] Pi's default editor is a `CustomEditor` with `embedWorkingStatus: true`.
- [ ] The first line of `Editor.render()` is the top border, drawn with `─` and `borderColor`.

The label replaces `render` on the editor instance and returns a new array with a labelled first line. Public API parity is partial in Pi 1.10.0: a `CustomEditor` subclass can override the protected `renderTopBorder()`, but only when no earlier extension set an editor, so the label would no longer compose with that editor. A public editor border decoration, such as a label slot in `ctx.ui`, would replace the instance hook.

## Limitations

- In Pi 1.10.0, Pi's MCP extension closes a removed connection asynchronously, and an attempt that has not created a connection yet stops once the server is unregistered (`startConnection` and the `mcp_servers_change` handler in `extensions/mcp/index.js`). [Profile MCP servers](mcp.md#profile-mcp-servers) states what the model sees while a server connects and just after a switch away from it. A switch [is refused while the agent runs](switching.md#when-a-switch-does-not-apply), so it cannot remove a server that a running script waits on.
- The extension uses `getAgentDir()`, not the SDK resource loader's directory override, so SDK hosts with a custom `agentDir` must set `PI_CODING_AGENT_DIR` to match.
