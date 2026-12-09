# [pi-profiles](README.md) development

## Constraints

- Claim the shortcut through the lifecycle, not `pi.registerShortcut()`.

## References

- Before changing tool resolution, search, restoration, or the editor label, read [Profiles internals](docs/internals.md).
- [Order switches against runs, tool changes, and server registrations](docs/adr/0001-order-switches-against-runs-tools-and-servers.md): shutdown, run holds, tool changes before servers, and `deny` timing.
- [Keep selection entries compatible and restore from branch evidence](docs/adr/0002-keep-selection-entries-compatible-and-restore-from-evidence.md): selection entry compatibility and which request proves a later loadout.
