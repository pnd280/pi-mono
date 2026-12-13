import { expect, test } from "vite-plus/test";

import { templateGuidance } from "./tool.ts";

test.each([
  ["spaced", ["--api-key", "sk-spaced-1", "--tools", "read"], ["sk-spaced-1"]],
  ["inline", ["--api-key=sk-inline-1"], ["sk-inline-1"]],
  [
    "repeated",
    ["--api-key", "sk-first-1", "--api-key", "sk-second-1"],
    ["sk-first-1", "sk-second-1"]
  ]
])("keeps a template's API key out of the tool description: %s", (_layout, launchArgs, keys) => {
  const description = templateGuidance(
    new Map([["t", { description: "Template", launchArgs, appendSystemPrompts: [] }]])
  );

  expect(description).toContain("launch_args:");
  for (const key of keys) expect(description).not.toContain(key);
});
