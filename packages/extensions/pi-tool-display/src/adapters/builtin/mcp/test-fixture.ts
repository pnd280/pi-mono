import type { ToolInfo } from "@earendil-works/pi-coding-agent";

/** Mirrors Pi 1.7.0 `createMcpToolDefinition` for a direct tool whose server omits `properties` and a description. */
export function builtinMcpToolInfo(server: string, tool: string): ToolInfo {
  const namespace = `mcp__${server}`;

  return {
    name: `${namespace}__${tool}`,
    exposure: "direct",
    namespace: { name: namespace, aliases: [server] },
    description: `Fixture tool ${tool}.`,
    parameters: { type: "object", properties: {} },
    sourceInfo: { path: "builtin:mcp", source: "builtin", scope: "user", origin: "top-level" }
  };
}
