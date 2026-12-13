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
