# Profiles test coverage for maintainers

[pi-profiles](../README.md)

## Must not regress

- **Critical, e2e:** Project profiles, presets, and `defaultProfile` apply only in a trusted project, where a project profile replaces the global one of its name and the other global profiles stay.
- **Critical, e2e:** A saved project profile or preset restores nothing after the project becomes untrusted, also when a global one has its name.
- **Critical, e2e:** A project profile or preset whose server uses `auth` is skipped, so none of its servers connect.
- **Critical, e2e:** Session entries keep only profile and preset names and scopes, never MCP server entries or their secrets.
- **High, e2e:** Startup `--profile` and `--mcp-presets` govern the first run, also after a tree navigation before it; after that run, navigation restores the branch.
- **High, e2e:** The run after a profile switch tells the model the new profile and its description in a notice after its prompt; the branch's first run, the runs after it, and a switch away and back add none.
- **High, e2e:** A preset turned on with `/mcp-presets` replaces the selected profile's server whose name differs only in `-` and `_`, and turning it off restores that server; a preset whose server clashes with an active preset's server stays off.

## Implementation constraints

The code cannot carry these reasons. The invariants above exercise some of them only in part, so a passing suite does not show that a constraint still holds. Read the section for the code you edit.

### Switch ordering

A switch awaits Pi between its steps, so it is ordered against runs and shutdown.

- Shutdown aborts the session controller synchronously in its lifecycle revoke callback, so no switch starts and menus close; cleanup then awaits the running switch, so it still saves its selection.
- A switch passes its promise to `prompt.hold`, and tree navigation, session switches, and `before_agent_start` await it, so a run builds its prompt from the finished switch.
- Startup flags win over a branch's saved state until the first run, user switch, or preset change: a tree navigation before then reapplies them through a startup switch, because callers such as pi-subagents resume with flags and navigate before that run. Set `flagsPending` before the startup switch is awaited, and clear it for a user switch inside `apply`, not after `switchTo` resolves.

### Presets and servers

- Write a `pi-profiles.mcp-presets` entry only when a toggle, the profile's `mcpPresets`, or an applicable `--mcp-presets` supplies a preset choice, never when a switch keeps the active presets.
- Pass an applicable `--mcp-presets` into the startup switch, so the startup profile's own presets never connect first. Save the flag's presets also when the startup profile does not apply, and show restoration warnings only when the restored presets stay active.
- Unregister every removed or changed server before any registers, so a failed registration never leaves a replaced server connected.

## Recheck on a Pi upgrade

No fingerprint, test, or type check covers this reliance on private Pi behaviour.

- `presets.ts` repeats Pi's MCP namespace rule (`-` becomes `_`), because pi-mcp is not a dependency.
- `planServers` keeps a server registered only when its entry serialises identically under `JSON.stringify`, as Pi compares it; key order matters, because Pi matches `toolExposure` patterns in key order.
- The editor label rewrites the first line of `render()`, which it assumes is Pi's `─` top border.
