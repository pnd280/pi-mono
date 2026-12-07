import { expect, it } from "vite-plus/test";

import { highlightCodeSelection } from "./index.ts";

it("marks each range of unhighlighted source without its terminal commands", () => {
  const source = "ab\u001b]0;evil\u0007cd ef";
  const result = highlightCodeSelection(source, {
    maxBytes: 1,
    maxLines: 1,
    maxLineBytes: 1,
    language: "typescript",
    ranges: [
      { line: 0, start: 1, end: 5 },
      { line: 0, start: 14, end: 16 }
    ],
    mark: (text) => `[${text}]`
  });

  expect(result).toEqual({ text: "a[b]cd [ef]", hasSelection: true });
});
