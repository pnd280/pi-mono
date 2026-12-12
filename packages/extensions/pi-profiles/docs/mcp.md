# Profile MCP servers and presets

[pi-profiles](../README.md)

## Profile MCP servers

A profile's `mcpServers` field defines MCP servers that pi-profiles registers while the profile is selected; see [profile fields](configuration.md#profile-fields) and [MCP servers](switching.md#mcp-servers).

- pi-profiles passes each entry to Pi unchanged: a relative `cwd` resolves from the session working directory, and `~/` names the home directory, as in `mcp.json`. This differs from `appendSystemPrompts`, which resolves from the settings file's directory.
- A new or changed server connects in the background after the switch, so its tools register after the switch.
- When Pi's codemode tool is active, the model's prompt can list a server whose entry gives tools `codemode` or `deferred` exposure as connecting while its connection attempt runs. A codemode call to one of its tools waits for that attempt, a minute at most per call, and fails if the server fails to connect, needs a sign-in, is still connecting after the minute, or connects without that tool.
- After a switch removes a server that is still connecting, and no server with the same name, or a name that differs from it only in `-` and `_`, replaces it, a new prompt can still list the server as connecting until Pi's connection attempt ends. A codemode call to one of its tools then waits for that attempt and can fail with `mcp__<server> has no tools`. Once the attempt has ended, the prompt no longer lists the server, and a call fails at once because the tool does not exist.
- To choose how the model reaches a server's tools, set `exposure` and `toolExposure` in the profile's entry, as in `mcp.json`.
- A profile server whose name is the name of a server in `mcp.json`, or differs from it only in `-` and `_`, loses: Pi uses the `mcp.json` server, and `/mcp` shows the override. pi-profiles cannot detect this.
- pi-profiles cannot turn off or change servers from `mcp.json`. To keep their tools away from the model, give them `hidden` exposure in `mcp.json`, which applies with every profile.
- With `--no-mcp`, with `"-builtin:mcp"` in `extensions`, or with an extension that replaces Pi's MCP support, profile servers connect only if a loaded extension supports registered MCP servers. Without one, nothing connects them, and Pi reports each registration as an extension error.

## MCP presets

An MCP preset is a named set of MCP servers in the section's `mcpPresets` field. You turn presets on and off with `/mcp-presets`, `--mcp-presets`, or a profile's `mcpPresets`; see [MCP preset fields](configuration.md#mcp-preset-fields).

- The registered servers are the selected profile's servers and the servers of the active presets.
- A preset that you turn on at run time with `/mcp-presets` or `--mcp-presets` replaces a server in the selected profile's `mcpServers` with the same name, or a name that differs from it only in `-` and `_`. Turning the preset off registers the profile server again.
- A profile's `mcpPresets` resolve after the global and project presets merge, so a project preset that replaces a global one can make a global profile that names it invalid.
- When the replaced server's tools registered earlier in the session, Pi can treat their names as taken and name the preset server's tools with a hash at the end, such as `mcp__my_db__ping_8e6b330c`.
- Two active presets never have servers whose names are the same or differ only in `-` and `_`. `/mcp-presets` refuses to turn on a preset that clashes with an active one, and names the active preset and the servers.
- `/mcp-presets <name>` turns a preset on or off, and `/mcp-presets clear` turns all of them off. Like a switch, a change is refused while the agent runs or a switch is in progress.
- The active presets stay in [settings order](configuration.md#preset-order), whatever order you turn them on in.
- In the interactive terminal, the footer shows the active presets by default as dim `MCP: <names>`, for example `MCP: github, tracker`, and the status clears when no preset is active. [pi-editor-widgets](../../pi-editor-widgets/README.md) can place or hide this status as `status:pi-profiles.mcp-presets`.
- Background connection, codemode waits, a relative `cwd`, the precedence of `mcp.json`, and `--no-mcp` work for preset servers as for [profile MCP servers](#profile-mcp-servers).
