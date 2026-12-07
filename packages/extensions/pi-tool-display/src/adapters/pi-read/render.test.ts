import { initTheme, type AgentToolResult } from "@earendil-works/pi-coding-agent";
import { beforeAll, expect, it } from "vite-plus/test";

import { createToolDisplayRenderers } from "../../rendering/cards.ts";
import { plainTheme as theme, renderContext } from "../../test-fixture.ts";
import { TranscriptCoordinator } from "../../transcript/coordinator.ts";
import { renderCard } from "../test-fixture.ts";
import { selectiveReadDisplayAdapter } from "./index.ts";

beforeAll(() => initTheme("dark", false));

it.each([
  { path: "example.txt", startLine: "1" },
  { path: "example.txt", limit: "3" },
  { path: "example.txt", selection: { startLine: 1, extra: null } }
])("keeps retained read arguments unchanged while rendering: %j", (args) => {
  const coordinator = new TranscriptCoordinator("read-arguments", { cwd: "/project" });
  const before = structuredClone(args);

  try {
    const call = coordinator.add({
      reference: { messageTimestamp: 1, contentIndex: 0, toolCallId: "read" },
      name: "read",
      args,
      adapter: selectiveReadDisplayAdapter,
      origin: "historical"
    });
    coordinator.result(
      call,
      { content: [{ type: "text", text: "source" }], details: undefined },
      { outcome: "success" }
    );
    const renderers = createToolDisplayRenderers("read", selectiveReadDisplayAdapter, {
      binding: { call, coordinator }
    });
    renderers.renderCall(args, theme, renderContext({ args })).render(120);
    expect(args).toEqual(before);
  } finally {
    coordinator.dispose();
  }
});

it("keeps a selected-source result unchanged through public cards", () => {
  const args = {
    path: "example.txt",
    startLine: "1",
    offset: 8,
    limit: 2,
    selection: { startLine: 9, startColumn: 2, endColumn: 3 }
  };
  const result: AgentToolResult<unknown> = {
    content: [
      {
        type: "text",
        text: "context\n\t界tail\n\n[9 more lines in file. Use offset=10 to continue.]"
      },
      { type: "text", text: "Selected source preview:\n界" }
    ],
    details: {
      selectiveRead: {
        sourceBlocks: 1,
        offset: 8,
        limit: 2,
        selection: { startLine: 9, startColumn: 2, endLine: 9, endColumn: 3 }
      }
    }
  };
  const before = structuredClone(result);
  for (const expanded of [false, true])
    renderCard("read", selectiveReadDisplayAdapter, args, result, { expanded, widths: [100] });

  expect(result).toEqual(before);
});
