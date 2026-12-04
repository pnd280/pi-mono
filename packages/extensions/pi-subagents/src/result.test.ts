import type { SessionStats } from "@earendil-works/pi-coding-agent";
import { expect, test } from "vite-plus/test";

import { runUsage } from "./result.ts";

function stats(total: number, cost: number): SessionStats {
  return {
    sessionFile: undefined,
    sessionId: "session",
    userMessages: 0,
    assistantMessages: 0,
    toolCalls: 0,
    toolResults: 0,
    totalMessages: 0,
    tokens: { input: total, output: 0, cacheRead: 0, cacheWrite: 0, total },
    cost
  };
}

test("missing or unchanged usage snapshots add no usage", () => {
  const model = { provider: "p", model: "m" };
  expect(runUsage(undefined, stats(20, 0.002), model, "task")).toBeUndefined();
  expect(runUsage(stats(10, 0.001), undefined, model, "task")).toBeUndefined();
  expect(runUsage(stats(10, 0.001), stats(10, 0.001), model, "task")).toBeUndefined();
});

test("run usage keeps a model ID that contains a slash", () => {
  expect(
    runUsage(
      stats(10, 0.001),
      stats(25, 0.003),
      { provider: "openrouter", model: "anthropic/claude" },
      "task"
    )
  ).toMatchObject({ provider: "openrouter", model: "anthropic/claude" });
});
