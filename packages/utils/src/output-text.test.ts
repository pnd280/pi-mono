import { expect, it } from "vite-plus/test";

import { joinOutputText, outputOmission, splitOutputText } from "./output-text.ts";

it("segments only generated notices without losing source or Unicode offsets", () => {
  const output = joinOutputText(["😀 [omitted]", outputOmission("[omitted]"), "tail"], "\n");
  const parts = splitOutputText(output);
  expect(parts).toEqual([
    { kind: "output", text: "😀 [omitted]\n" },
    { kind: "omission", text: "[omitted]" },
    { kind: "output", text: "\ntail" }
  ]);
  expect(splitOutputText(outputOmission("all"))).toEqual([{ kind: "omission", text: "all" }]);
  const adjacent = splitOutputText(joinOutputText([outputOmission("a"), outputOmission("b")]));
  expect(adjacent.map(({ text }) => text).join("")).toBe("ab");
  expect(adjacent.every(({ kind }) => kind === "omission")).toBe(true);
});
