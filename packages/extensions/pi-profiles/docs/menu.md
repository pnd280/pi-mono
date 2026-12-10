# Profile menu

[pi-profiles](../README.md)

In the interactive terminal, `/profile` opens a menu of the profiles. Type to search. The details of the selected row show below the list. When the terminal is short, the menu cuts the details and marks the cut with `…`. Press **Ctrl+P** to open a scrollable preview of the full details; closing it returns to the same row.

The menu shows the state when it opens. In RPC mode, `/profile` shows a plain list of the profiles instead.

## Profile list

- The list shows the profiles, then `clear`, and marks the current one. Press **Enter** to switch.
- The details start with the full profile name, marked `(current)` for the current one.
- The details show the profile's model, thinking level, "MCP servers: <names>" (or "none"), "MCP presets: <names>" ("unchanged" without `mcpPresets`, or "MCP presets: none; a switch turns off the active presets" for `[]`), and appended prompts.
- The details of `clear` say that it stops the current profile's MCP servers and adds no system prompts, and that the model, the thinking level, and the active MCP presets stay.
- The details also show when the model is unknown or has no credentials.

## MCP presets menu

In the interactive terminal, `/mcp-presets` opens a list of the [MCP presets](mcp.md#mcp-presets), marked `[x]` when on. Type to search. When no presets are configured, `/mcp-presets` shows a warning instead.

- Press **Enter** to turn the selected preset on or off. The list stays open.
- A toggle that succeeds updates the row's mark and the details. When pi-profiles [refuses a toggle](mcp.md#mcp-presets), the row stays unchanged and a warning shows.
- The details start with the preset's name and state. For an off preset that clashes with an active one, they then name the clashing servers. When the preset has a server that replaces one of the selected profile's servers, they name those servers. The settings scope, the servers, and the description, when the preset has one, follow, so a long description does not hide the state.
- Press **Ctrl+P** to open a scrollable preview of the full details.

In RPC mode, `/mcp-presets` shows a plain selection dialog of the presets, marked `[x]` when on, with `clear` as the last choice. Choosing a preset turns it on or off.
