# Profiles internals for maintainers

[pi-profiles](../README.md)

## Selection

The [selection](../src/selection.ts) module owns the selection entry, the profile change notice, and the run record. The [adapter](../src/index.ts) applies each switch, and the menu switches through the same `switchTo` path as `/profile <name>`.

Restore only what Pi doesn't. Pi restores the model and the thinking level; [Pi compatibility](pi-compatibility.md#restoration) lists when, and [sessions](sessions.md#restoration) gives what the extension restores.

## MCP presets

The [presets](../src/presets.ts) module owns the preset rules: the preset resolution, the effective servers, the namespace clashes, the toggle, the `--mcp-presets` parsing, the restoration of saved presets, and the server plan, `planServers`. The [adapter](../src/index.ts) keeps the active presets and runs the unregistrations of each plan, for removed and changed servers, before its registrations, so that a preset server can replace a profile server in its namespace; [MCP servers](pi-compatibility.md#mcp-servers) lists the Pi contract that frees the namespace.

- Write a `pi-profiles.mcp-presets` entry only when a toggle, the profile, or an applicable `--mcp-presets` flag supplies a preset choice, never when a switch keeps the active presets, as for a profile without `mcpPresets` or a `defaultProfile` on a branch with saved presets. [Sessions](sessions.md#restoration) and [testing](testing.md#mcp-presets) give the secret-free entry contract.
- Pass an applicable `--mcp-presets` list into the startup switch through `PresetPolicy`, instead of letting the startup profile connect its own presets first, and save the flag's presets also when the startup profile does not apply. Show restoration warnings only when the restored presets stay active; see [startup MCP presets](sessions.md#startup-mcp-presets).

## Editor

The [label](../src/editor-label.ts) draws the profile name in the editor border.

- Keep the editor that Pi or an earlier extension set.
- Draw the profile name only over a plain top border, so that the border's own text stays.
