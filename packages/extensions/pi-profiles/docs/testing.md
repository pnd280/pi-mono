# Profiles test coverage for maintainers

[pi-profiles](../README.md)

## Must not regress

- **Critical, e2e:** Project profiles, presets, and `defaultProfile` apply only in a trusted project, where a project profile replaces the global one of its name and the other global profiles stay.
- **Critical, e2e:** A saved project profile or preset restores nothing after the project becomes untrusted, also when a global one has its name.
- **Critical, e2e:** A project profile or preset whose server uses `auth` is skipped, so none of its servers connect.
- **Critical, e2e:** Session entries keep only profile and preset names and scopes, never MCP server entries or their secrets.
- **High, e2e:** Startup `--profile` and `--mcp-presets` govern the first run, also after a tree navigation before it; after that run, navigation restores the branch.

## Manual checks

Setup: two profiles with models, prompts, and servers, MCP presets `db` (server `my_db`), `a` (server `x-y`), and `b` (server `x_y`), and a profile `p` with server `my-db`, in `~/.pi/agent/settings.json`.

| Do                                                                                            | Expect                                                                                                                                                                |
| --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Press **Alt+I** repeatedly, also once while a response streams.                               | Each press selects the next profile, then no profile, with a notification and the name in the editor border; during the response a warning shows and nothing changes. |
| Start a response.                                                                             | Pi's working status and the profile name both show in the editor border.                                                                                              |
| Run `/profile` in a short terminal, select a profile with long prompts, and press **Ctrl+P**. | The details end with `…`, and the preview scrolls to the full text and returns to the same row.                                                                       |
| Send a prompt, switch profile, and send another.                                              | Only the second run shows a profile notice.                                                                                                                           |
| Switch to `p`, run `/mcp-presets db` twice, and `/mcp` after each.                            | `my_db` replaces `my-db` and the footer shows `MCP: db`; then `my-db` returns and the footer status clears.                                                           |
| Run `/mcp-presets a`, then `/mcp-presets b`.                                                  | `b` stays off, and the warning names preset `a` and the servers `x_y` and `x-y`.                                                                                      |
| With `db` on, quit, run `pi --continue`, and `/tree` to the first prompt.                     | After resume the footer shows `MCP: db`; after `/tree` it clears.                                                                                                     |
