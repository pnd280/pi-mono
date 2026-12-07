import { initTheme, type AgentToolResult } from "@earendil-works/pi-coding-agent";
import { beforeAll, expect, it } from "vite-plus/test";

import { renderCard } from "../../test-fixture.ts";
import { toolSearchDisplayAdapter as adapter } from "./index.ts";

beforeAll(() => initTheme("dark", false));

it("keeps search arguments and results unchanged while rendering", () => {
  const args = { query: "github issues" };
  const supplied: AgentToolResult<unknown> = {
    content: [{ type: "text", text: "Loaded 1 tool. They are available from your next call:" }],
    details: { loaded: ["gh_list"] }
  };
  const before = structuredClone({ args, supplied });

  for (const showParameters of [false, true])
    for (const expanded of [false, true])
      renderCard("tool_search", adapter, args, supplied, { expanded, showParameters });

  expect({ args, supplied }).toEqual(before);
});
