import { expect, it } from "vite-plus/test";

import { parsePatch } from "./patch.ts";

it("accepts one unified patch within the byte bound with ordered, nonoverlapping hunks", () => {
  for (const [label, patch] of [
    ["hunk count mismatch", "@@ -1,2 +1 @@\n-old\n+new\n"],
    [
      "multi-file input",
      "--- a\n+++ b\n@@ -1 +1 @@\n-old\n+new\n--- c\n+++ d\n@@ -1 +1 @@\n-c\n+d\n"
    ],
    [
      "mode-only entry before a text change",
      "diff --git a/a b/a\nold mode 100644\nnew mode 100755\ndiff --git a/b b/b\n--- a/b\n+++ b/b\n@@ -1 +1 @@\n-old\n+new\n"
    ],
    ["overlap in the old file", "@@ -1 +1 @@\n-a\n+b\n@@ -1 +2 @@\n-c\n+d\n"],
    ["overlap in the new file", "@@ -1 +1 @@\n-a\n+b\n@@ -2 +1 @@\n-c\n+d\n"]
  ] as const)
    expect(parsePatch(patch, 1024), label).toBeUndefined();

  const multibyte = "@@ -0,0 +1 @@\n+界\n";
  expect(parsePatch(multibyte, Buffer.byteLength(multibyte))).toBeDefined();
  expect(parsePatch(multibyte, Buffer.byteLength(multibyte) - 1)).toBeUndefined();
});
