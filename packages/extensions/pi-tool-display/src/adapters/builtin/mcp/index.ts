import type { ToolInfo } from "@earendil-works/pi-coding-agent";
import { z } from "zod";

import type { BorrowedToolResult, ToolDisplayAdapter } from "../../../contracts.ts";
import { registeredBy } from "../../provenance.ts";
import { truncationNotices } from "../../truncation.ts";

const argsSchema = z.record(z.string(), z.unknown());
const parametersSchema = z.object({
  type: z.literal("object"),
  properties: z.record(z.string(), z.unknown())
});
const nonempty = z.string().min(1);
const detailsSchema = z.object({
  server: nonempty,
  tool: nonempty,
  fullOutputPath: nonempty.optional()
});
const resultDetailsSchema = z.union([detailsSchema, z.strictObject({})]).optional();

function details(result: BorrowedToolResult | undefined) {
  return detailsSchema.safeParse(result?.details).data;
}

const mcpToolDisplayAdapter: ToolDisplayAdapter = {
  id: "builtin:mcp",
  family: "invocation",
  alwaysShowParameters: true,
  supports: (args, result) =>
    argsSchema.safeParse(args).success && resultDetailsSchema.safeParse(result.details).success,
  mcp(_args, result) {
    const identity = details(result);

    return identity && result
      ? {
          server: identity.server,
          tool: identity.tool,
          content: result.content.map((block) =>
            block.type === "text"
              ? { type: "text", text: block.text }
              : { type: "media", mimeType: block.mimeType }
          )
        }
      : undefined;
  },
  notices(result, expanded) {
    const path = expanded ? undefined : details(result)?.fullOutputPath;

    return path ? truncationNotices("MCP", path) : [];
  },
  summaryItems: () => [{ category: "mcp" }]
};

export function builtinMcpAdapter(tool: ToolInfo | undefined): ToolDisplayAdapter | undefined {
  if (
    !tool?.name.startsWith("mcp__") ||
    !tool.namespace?.name.startsWith("mcp__") ||
    !registeredBy(tool, "builtin:mcp") ||
    !parametersSchema.safeParse(tool.parameters).success
  )
    return undefined;

  return mcpToolDisplayAdapter;
}
