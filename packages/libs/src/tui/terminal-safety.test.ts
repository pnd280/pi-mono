import { expect, it } from "vite-plus/test";

import { highlightCodeSelection } from "./components/code-highlight/index.ts";
import { displayText, styledOutput } from "./terminal-text/index.ts";

it("retains only SGR styling while normalizing whitespace and removing controls", () => {
  const text = "\x1b]52;c;YQ==\x07\x9fapc\x1b[32m\x9c\x1b[2J\x1b[31mred\b\x1b[0m\r\n\ttext\x00\x07";
  expect(styledOutput(text)).toBe("\x1b[31mred\x1b[0m\n    text");
  expect(styledOutput("\x1b[31")).toBe("");
  expect(styledOutput("\x1bPclipboard\x1b\\visible")).toBe("visible");
});

it("removes terminal commands and controls from display text", () => {
  const source =
    "\x1b]52;c;YQ==\x07\x1b[2Jbefore\x1b[?25lordinary\x1b[31mred\b\x1b[0m\r\n\ttext\x00\x07";
  expect(displayText(source)).toBe("beforeordinaryred\n    text");
  expect(displayText("\x1bPpayload\x1b\\ok\x9b2J\x9fapc\x1b[32m\x9c\x00")).toBe(
    "Ppayload\\ok2Japc"
  );
});

it("drops source terminal commands from a highlighted selection", () => {
  const result = highlightCodeSelection("ab\u001b]0;evil\u0007cd ef", {
    maxBytes: 1,
    maxLines: 1,
    maxLineBytes: 1,
    language: "typescript",
    ranges: [{ line: 0, start: 1, end: 5 }],
    mark: (text) => `[${text}]`
  });

  expect(result).toEqual({ text: "a[b]cd ef", hasSelection: true });
});
