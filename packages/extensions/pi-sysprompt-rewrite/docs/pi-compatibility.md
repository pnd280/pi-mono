# Pi compatibility for maintainers

[pi-sysprompt-rewrite](../README.md)

> Last verified against Pi 1.10.0 with package checks, the e2e test, a source review of the prompt section builder and the Pi 1.9.1 to 1.10.0 MCP and codemode changes, the [manual checks](testing.md#manual-checks) in an offline SDK session with a faux provider, and an offline SDK probe of the `codemode` and `mcp_servers` sections with fake stdio MCP servers that were connected, still connecting, failed at the first connection, or failed to reconnect. Not covered: a server that needs sign-in, which follows from source only; live MCP servers; and live Anthropic acceptance of the README example, including requests that continue a message thread.

## Upgrade procedure

Run the e2e test and the [manual checks](testing.md#manual-checks).

## Checklist

[Extension](../src/index.ts):

- [ ] Each `match` of the [README example](../README.md#configuration) still matches a line of Pi's `docs` section.
- [ ] Pi still builds its prompt from the sections that the [README](../README.md#usage) lists.
- [ ] Pi stores each section except `preamble` as `<name>\n…\n</name>`.
- [ ] The bash and PowerShell tools' guideline is still `You can inspect PI_* environment variables for current model and session details.`, and Pi still renders it in `rules` as a bullet of its own line.
- [ ] The `docs` section still holds only documentation paths and reading hints, which the [docs collapse](../README.md#docs-collapse) moves to the file.
- [ ] Pi still runs `before_agent_start` before each run's requests, passes all its handlers one `systemPromptOptions` object, and sets that object's `forceSystemPrompt` when a handler returns `systemPrompt` (`emitBeforeAgentStart` in `extensions/runner.js`, `_installAgentForcedPromptProjection` in `agent-session.js`).

If Pi changes the wrapper, rules see the tags and `^` or `$` stop matching the start and end of the section body. If the example stops matching, it rewrites nothing, and the user sees Pi's wording without a warning. If the guideline changes, the docs collapse leaves it in `rules` and the pointer line omits the PI_* hint, also without a warning. If Pi stops recording the force in that object, the extension writes a docs file that no request points to, also without a warning.

## Limitations

- See [Anthropic message threading](../../pi-model-prompt/docs/pi-compatibility.md#limitations) for when rewritten system text is sent again.
- In Pi 1.9.1 to 1.10.0, a server is eligible for `mcp_servers` when it is enabled and its `exposure` or `toolExposure` configures `codemode` or `deferred` exposure, whether or not the server offers such a tool. Without a `codemode` section, `mcp_servers` lists every eligible server, up to a size limit (`renderServersSection` in `extensions/mcp/index.js`).
- Pi 1.8.0 writes no `codemode` section. In Pi 1.9.0 to 1.10.0, the codemode extension writes the section when `codemode` is active as its `before_agent_start` handler runs and it has a tool or namespace to list; otherwise it deletes the section (`before_agent_start` in `extensions/codemode/index.js`). The section lists the namespaces of the registered tools with `codemode` or `deferred` exposure, and in codemode-only mode also those of the active `direct` tools (`createCodemodeSection` in `extensions/codemode/tool.js`). In Pi 1.10.0 it also lists each pending MCP namespace; while none of the server's tools is listed, its line starts with `- mcp__<name> (connecting: its tools are not listed yet; a call to one by name waits for it)` (`PENDING_NOTE` in `pi-codemode` `discovery.js`).
- When the `codemode` section exists, the MCP extension leaves out of `mcp_servers` each server with a registered `codemode` or `deferred` tool (Pi 1.9.1 to 1.10.0) and, in Pi 1.10.0, each server whose namespace is pending (`before_agent_start` in `extensions/mcp/index.js`). An eligible server that fails or needs sign-in before it registers tools can appear in `mcp_servers` once its connection attempt ends. A server that fails to reconnect keeps its registered tools, so one with a `codemode` or `deferred` tool stays only in `codemode`.
- In codemode-only mode, an eligible server with an active `direct` tool and no registered `codemode` or `deferred` tool can appear in both sections if its namespace is not pending, for example when `toolExposure` names a tool the server doesn't offer. A rule written for Pi 1.8.0 that lists only `mcp_servers` can therefore miss a server; the [README](../README.md#usage) tells users to list both sections.
- In Pi 1.10.0, a rule anchored on `- mcp__<name>: ` silently misses a `codemode` line with a connecting note or without a summary, and every server entry in `mcp_servers`, which reads `- mcp__<name> (codemode)` or `- mcp__<name> (tool_search)`, optionally followed by `: <summary>`.
