import {
  initTheme,
  type AgentToolResult,
  type CodemodeToolDetails,
  type ToolInfo
} from "@earendil-works/pi-coding-agent";
import { assert, beforeAll, expect, it } from "vite-plus/test";

import { renderCard } from "../../test-fixture.ts";
import { builtinCodemodeAdapter } from "./index.ts";

const info: ToolInfo = {
  name: "codemode",
  exposure: "direct",
  description: "Run JavaScript that calls other tools.",
  parameters: { type: "object", required: ["code"], properties: { code: { type: "string" } } },
  sourceInfo: { path: "builtin:codemode", source: "builtin", scope: "user", origin: "top-level" }
};

beforeAll(() => initTheme("dark", false));

it("keeps codemode arguments and results unchanged while rendering compact and expanded cards", () => {
  const adapter = builtinCodemodeAdapter(info);
  assert(adapter, "the built-in codemode adapter matches");
  const args = { code: 'const result = await tools.bash({ command: "printf nested-output" });' };
  const supplied: AgentToolResult<unknown> = {
    content: [
      { type: "text", text: "Script completed\nWall time 0.1 seconds\nOutput:\n" },
      { type: "text", text: "distinct-result-body" }
    ],
    details: {
      calls: [
        { id: "p/1", name: "read", args: '{"path":"nested.txt"}', status: "ok", durationMs: 4 },
        { id: "p/2", name: "bash", args: "{}", status: "error", error: "first\nsecond" }
      ]
    } satisfies CodemodeToolDetails
  };
  const before = structuredClone({ args, supplied });
  for (const expanded of [false, true])
    renderCard("codemode", adapter, args, supplied, { expanded });
  expect({ args, supplied }).toEqual(before);
});
