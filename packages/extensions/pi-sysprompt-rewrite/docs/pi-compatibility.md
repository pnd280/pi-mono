# Pi compatibility for maintainers

[pi-sysprompt-rewrite](../README.md)

> Last verified against Pi 1.9.1 with package checks, the e2e test, a source review of the prompt section builder, and the [manual checks](testing.md#manual-checks) in an offline SDK session with a faux provider. Not covered: live Anthropic acceptance of the README example, including requests that continue a message thread.

## Upgrade procedure

Run the e2e test and the [manual checks](testing.md#manual-checks).

## Checklist

[Extension](../src/index.ts):

- [ ] Each `match` of the [README example](../README.md#configuration) still matches a line of Pi's `docs` section.
- [ ] Pi still builds its prompt from the sections that the [README](../README.md#usage) lists.
- [ ] Pi stores each section except `preamble` as `<name>\n…\n</name>`.
- [ ] The bash and PowerShell tools' guideline is still `You can inspect PI_* environment variables for current model and session details.`, and Pi still renders it in `rules` as a bullet of its own line.
- [ ] The `docs` section still holds only documentation paths and reading hints, which the [docs collapse](../README.md#docs-collapse) moves to the file.

If Pi changes the wrapper, rules see the tags and `^` or `$` stop matching the start and end of the section body. If the example stops matching, it rewrites nothing, and the user sees Pi's wording without a warning. If the guideline changes, the docs collapse leaves it in `rules` and the pointer line omits the PI_* hint, also without a warning.

## Limitations

- See [Anthropic message threading](../../pi-model-prompt/docs/pi-compatibility.md#limitations) for when rewritten system text is sent again.
- In Pi 1.8.0 to 1.9.1, `mcp_servers` lists the enabled servers whose `exposure` or `toolExposure` gives a tool `codemode` or `deferred` exposure, up to a size limit (`renderServersSection` in `extensions/mcp/index.js`).
- In Pi 1.9.0 and 1.9.1, when `codemode` is active as its `before_agent_start` handler runs, the codemode extension writes a `codemode` section. The section lists the namespaces of the registered tools with `codemode` or `deferred` exposure, and in codemode-only mode also those of the active `direct` tools (`createCodemodeSection` in `extensions/codemode/tool.js`). Pi 1.8.0 wrote no `codemode` section.
- In Pi 1.9.0 and 1.9.1, when the `codemode` section exists, the MCP extension leaves out of `mcp_servers` each server that has a registered tool with `codemode` or `deferred` exposure (`before_agent_start` in `extensions/mcp/index.js`). A server from the list above that has no such registered tool stays in `mcp_servers`, so in codemode-only mode a server with an active `direct` tool can appear in both sections. A rule written for Pi 1.8.0 that lists only `mcp_servers` can therefore miss a server; the [README](../README.md#usage) tells users to list both sections.
