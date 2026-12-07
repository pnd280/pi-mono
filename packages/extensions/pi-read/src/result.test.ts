import {
  appendPreview,
  interpretReadResult,
  type ReadResult,
  type ReadResultView
} from "pi-read/result";
import { describe, expect, it } from "vite-plus/test";

import { selectionSchema } from "./selection.ts";

const span = (startLine: number, endLine = startLine) =>
  selectionSchema.parse({ startLine, endLine });

const text = (...texts: string[]) => texts.map((text) => ({ type: "text" as const, text }));

function result(source: string, details?: unknown): ReadResultView {
  return { content: text(source), details };
}

describe("preview provenance", () => {
  it("restores serialised provenance without replacing borrowed blocks or unrelated details", () => {
    const persisted: ReadResultView = {
      content: text("Selected source preview:\nsource", "more source\n", "preview"),
      details: {
        selectiveRead: { sourceBlocks: 2, selection: span(1) },
        unrelated: { retained: true }
      }
    };
    // oxlint-disable-next-line typescript/no-unsafe-assignment
    const retained: ReadResultView = JSON.parse(JSON.stringify(persisted));
    const before = structuredClone(retained);
    Object.freeze(retained.content);
    for (const block of retained.content) Object.freeze(block);
    Object.freeze(retained);
    const interpreted = interpretReadResult(retained);

    expect(interpreted.valid).toBe(true);
    expect(interpreted.preview).toEqual({ kind: "valid", contentIndex: 2 });
    expect(interpreted.sourceContent).toEqual(retained.content.slice(0, 2));
    expect(interpreted.sourceContent[0]).toBe(retained.content[0]);
    expect(interpreted.document?.lines).toEqual([
      "Selected source preview:",
      "source",
      "more source"
    ]);
    expect(retained).toEqual(before);
  });

  it("never hides unmarked source, even when its text looks like a preview", () => {
    for (const details of [undefined, {}, { unrelated: true }, { selectiveRead: undefined }]) {
      const retained = result("Selected source preview:\nsource", details);
      const interpreted = interpretReadResult(retained);
      expect(interpreted.valid).toBe(true);
      expect(interpreted.preview).toEqual({ kind: "absent" });
      expect(interpreted.sourceContent).toBe(retained.content);
    }
  });

  const image = { type: "image" as const, data: "AA==", mimeType: "image/png" };

  it.each([
    { sourceBlocks: 0, content: text("source") },
    ...[0.5, 2, "1", null, undefined].map((sourceBlocks) => ({
      sourceBlocks,
      content: text("source", "preview")
    })),
    ...[
      text("source"),
      text("source", "preview", "unowned"),
      [...text("source"), image],
      [image, ...text("preview")]
    ].map((content) => ({ sourceBlocks: 1, content }))
  ])(
    "preserves all retained blocks for a malformed count or preview position: %j",
    ({ sourceBlocks, content }) => {
      const retained: ReadResultView = {
        content,
        details: { selectiveRead: { sourceBlocks, selection: span(1) } }
      };
      const interpreted = interpretReadResult(retained);
      expect(interpreted.valid).toBe(false);
      expect(interpreted.preview).toEqual({ kind: "invalid" });
      expect(interpreted.sourceContent).toBe(content);
      const texts = content.flatMap((block) => (block.type === "text" ? [block.text] : []));
      if (texts.length === content.length) expect(interpreted.document?.lines).toEqual(texts);
    }
  );

  it("distinguishes absent provenance from invalid unrelated details", () => {
    for (const details of [
      null,
      "details",
      { truncation: { outputLines: -1 } },
      { truncation: { outputLines: 0.5 } }
    ]) {
      const interpreted = interpretReadResult(result("source", details));
      expect(interpreted.valid).toBe(false);
      expect(interpreted.preview).toEqual({ kind: "absent" });
      expect(interpreted.document?.lines).toEqual(["source"]);
    }

    const retained = {
      content: text("source", "preview"),
      details: {
        selectiveRead: { sourceBlocks: 1, selection: span(1) },
        truncation: { outputLines: -1 }
      }
    } satisfies ReadResultView;
    const interpreted = interpretReadResult(retained);

    expect(interpreted.preview.kind).toBe("invalid");
    expect(interpreted.sourceContent).toBe(retained.content);
  });
});

it("preserves invalid details when appending, and replaces only a validated preview", () => {
  const retained: ReadResult = {
    content: text("source", "retained unknown block"),
    details: { selectiveRead: { sourceBlocks: 9, selection: span(1) } }
  };
  expect(appendPreview(retained, { path: "a.ts" }, span(1))).toBe(retained);
  const invalidNative: ReadResult = {
    content: text("native diagnostic"),
    details: {
      truncation: {
        content: "",
        truncated: true,
        truncatedBy: "bytes",
        totalLines: 1,
        totalBytes: 60 * 1024,
        outputLines: -1,
        outputBytes: 0,
        lastLinePartial: false,
        firstLineExceedsLimit: true,
        maxLines: 2000,
        maxBytes: 50 * 1024
      }
    }
  };
  expect(appendPreview(invalidNative, { path: "a.ts" }, span(1))).toBe(invalidNative);
  const details = {
    selectiveRead: { sourceBlocks: 1, selection: span(2) },
    unrelated: { retained: true }
  };
  const valid: ReadResult = {
    content: text("source", "old preview"),
    details
  };
  const updated = appendPreview(valid, { path: "a.ts" }, span(1));
  expect(updated.content).toEqual([
    valid.content[0],
    { type: "text", text: "Selected source preview:\nsource" }
  ]);
  expect(updated.content[0]).toBe(valid.content[0]);
  expect(valid.content[1]).toEqual({ type: "text", text: "old preview" });
  expect(updated.details).toEqual({
    ...details,
    selectiveRead: { sourceBlocks: 1, selection: span(1) }
  });
});

it.each([
  {
    name: "a same-line span at line and column one ends after a surrogate pair",
    text: "😀tail",
    offset: 1,
    selection: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 2 },
    preview: "Selected source preview:\n😀",
    ranges: [{ line: 0, start: 0, end: 2 }]
  },
  {
    name: "an absolute multiline span clips only its first and last code-point columns",
    text: "outside\nx😀A\u0301B\nmiddle😀\n😀界tail\noutside",
    offset: 10,
    selection: { startLine: 11, startColumn: 4, endLine: 13, endColumn: 3 },
    preview: "Selected source preview:\n\u0301B\nmiddle😀\n😀界",
    ranges: [
      { line: 1, start: 4, end: 6 },
      { line: 2, start: 0, end: 8 },
      { line: 3, start: 0, end: 3 }
    ]
  }
])(
  "maps source coordinates to preview text and UTF-16 highlights: $name",
  ({ text, offset, selection: input, preview, ranges }) => {
    const native = {
      content: [{ type: "text", text }],
      details: undefined
    } satisfies ReadResult;
    const selection = selectionSchema.parse(input);
    const window = { offset };
    const interpreted = interpretReadResult(native, window);

    expect(
      appendPreview(native, { path: "source.ts", ...window }, selection).content.at(-1)
    ).toEqual({ type: "text", text: preview });
    expect(interpreted.document?.select(selection).ranges).toEqual(ranges);
    expect(interpreted.blocks[0]?.highlight(text, selection)).toEqual(ranges);
  }
);

describe("native source windows", () => {
  it("bounds multi-block source by returned counts despite trailing newlines and empty blocks", () => {
    const retained: ReadResultView = {
      content: text(
        "alpha\n",
        "",
        "\t😀界tail\nnext\n\n[3 more lines in file. Use offset=15 to continue.]",
        "preview"
      ),
      details: {
        selectiveRead: { sourceBlocks: 3, selection: span(1) },
        truncation: { outputLines: 5 }
      }
    };
    const interpreted = interpretReadResult(retained, { offset: 10, limit: 1 });
    expect(interpreted.document?.lines).toEqual(["alpha", "", "", "\t😀界tail", "next"]);
    expect(interpreted.blocks[3]).toBeUndefined();
  });
});
