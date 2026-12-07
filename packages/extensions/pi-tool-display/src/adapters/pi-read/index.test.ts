import type { AgentToolResult } from "@earendil-works/pi-coding-agent";
import { expect, it } from "vite-plus/test";

import { selectiveReadDisplayAdapter as adapter } from "./index.ts";

function context(result: AgentToolResult<unknown>, contentIndex = 0) {
  return {
    result,
    contentIndex,
    isError: false,
    isPartial: false,
    isCancelled: false,
    expanded: true
  };
}

it("normalizes display arguments without mutating retained input", () => {
  const args = {
    path: "a.ts",
    offset: null,
    limit: null,
    selection: { startLine: 2, startColumn: null, endLine: null, endColumn: null }
  };
  const before = structuredClone(args);
  const text = "first\nsecond\nthird";
  const value: AgentToolResult<unknown> = {
    content: [text, "preview"].map((text) => ({ type: "text", text })),
    details: {
      selectiveRead: { sourceBlocks: 1, selection: { startLine: 2, startColumn: 1, endLine: 2 } }
    }
  };

  expect(adapter.supports?.(args, value)).toBe(true);
  adapter.invocation?.(args);
  adapter.exploration?.(args, value);
  adapter.textParts?.(text, args, context(value));
  expect(args).toEqual(before);
});

it("keeps multi-block selected-read results unchanged during interpretation", () => {
  const first = "alpha\n";
  const second = "\t😀界tail\nnext\n\n[3 more lines in file. Use offset=14 to continue.]";
  const value: AgentToolResult<unknown> = {
    content: [first, second, "model preview"].map((text) => ({ type: "text", text })),
    details: {
      selectiveRead: {
        sourceBlocks: 2,
        offset: 10,
        limit: 1,
        selection: { startLine: 12, startColumn: 2, endLine: 20 }
      },
      truncation: { outputLines: 4, truncated: true }
    }
  };
  const before = structuredClone(value);
  const args = {
    path: "a.ts",
    offset: 10,
    limit: 1,
    selection: { startLine: 12, startColumn: 2, endLine: 20 }
  };

  expect(adapter.supports?.(args, value)).toBe(true);
  value.content.forEach((block, index) => {
    if (block.type === "text") adapter.textParts?.(block.text, args, context(value, index));
  });
  expect(value).toEqual(before);
});
