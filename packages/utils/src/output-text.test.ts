import { expect, it } from "vite-plus/test";

import { joinOutputText, outputOmission, splitOutputText } from "./output-text.ts";

it("segments only generated notices without losing source or Unicode offsets", () => {
  const notices = joinOutputText([outputOmission("[omitted]"), outputOmission("b")]);
  const parts = splitOutputText(joinOutputText(["😀 [omitted]", notices, "tail"], "\n"));
  expect(parts).toEqual([
    { kind: "output", text: "😀 [omitted]\n" },
    { kind: "omission", text: "[omitted]" },
    { kind: "omission", text: "b" },
    { kind: "output", text: "\ntail" }
  ]);
  expect(splitOutputText(outputOmission("all"))).toEqual([{ kind: "omission", text: "all" }]);
});
