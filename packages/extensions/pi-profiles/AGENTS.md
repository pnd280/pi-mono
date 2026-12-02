# [pi-profiles](README.md) development

## Constraints

- Claim the shortcut through the lifecycle, not `pi.registerShortcut()`.

## References

- [Tool resolution](docs/internals.md#tool-resolution): patterns, `defer`, groups, and the menu's change preview.
- [Tool search](docs/internals.md#tool-search): the extension's `tool_search` implementation.
- [Restoration](docs/internals.md#restoration): resume, `/fork`, `/tree`, and `/reload` handling.
- [Editor](docs/internals.md#editor): the editor label.
- [Order switches against runs, tool changes, and server registrations](docs/adr/0001-order-switches-against-runs-tools-and-servers.md): shutdown, run holds, tool changes before servers, and `deny` timing.
- [Keep selection entries compatible and restore from branch evidence](docs/adr/0002-keep-selection-entries-compatible-and-restore-from-evidence.md): selection entry compatibility and which request proves a later loadout.
