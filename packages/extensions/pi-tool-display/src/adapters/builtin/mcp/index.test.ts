import { initTheme, type AgentToolResult } from "@earendil-works/pi-coding-agent";
import { beforeAll, expect, it } from "vite-plus/test";

import { renderCard } from "../../test-fixture.ts";
import { builtinMcpAdapter } from "./index.ts";
import { builtinMcpToolInfo } from "./test-fixture.ts";

beforeAll(() => initTheme("dark", false));

it("keeps MCP arguments, results, and image bytes unchanged while rendering", () => {
  const info = builtinMcpToolInfo("exa", "web_search_exa");
  const args = { query: "vite plus release notes" };
  const supplied: AgentToolResult<unknown> = {
    content: [
      { type: "text", text: "before" },
      { type: "image", mimeType: "image/png", data: "PRIVATE_IMAGE_BYTES" },
      { type: "text", text: "after" }
    ],
    details: { server: "exa.ai", tool: "web.search" }
  };
  const before = structuredClone({ args, supplied });
  renderCard(info.name, builtinMcpAdapter(info)!, args, supplied, { widths: [180] });
  expect({ args, supplied }).toEqual(before);
});
