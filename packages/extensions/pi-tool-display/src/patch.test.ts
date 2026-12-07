import { expect, it } from "vite-plus/test";

import { parseRetainedPatch } from "./diff.ts";
import { parsePatch } from "./patch.ts";

const maxBytes = 128 * 1024;

it("rejects malformed, multi-file, and overlapping or reversed patches", () => {
  for (const patch of [
    "+1 legacy",
    "+++ b\n@@ -1 +1 @@\n-old\n+new\n",
    "---a\n+++ b\n@@ -1 +1 @@\n-old\n+new\n",
    "--- a\n+++b\n@@ -1 +1 @@\n-old\n+new\n",
    "@@ -1,2 +1 @@\n-old\n+new\n",
    "@@ -1 +1 @@\n-old\n+new\n+extra\n",
    "@@ -1 +1 @@\n context only\n",
    "@@ -0 +0 @@\n-old\n+new\n",
    "@@ -9007199254740992 +1 @@\n-old\n+new\n",
    "@@ -1 +1 @@\n-old\n+new\n\\ Not a newline marker\n",
    "--- a\n+++ b\n@@ -1 +1 @@\n-old\n+new\n--- c\n+++ d\n@@ -1 +1 @@\n-c\n+d\n",
    "@@ -1 +1 @@\n-a\n+b\n@@ -1 +2 @@\n-c\n+d\n",
    "@@ -1 +1 @@\n-a\n+b\n@@ -2 +1 @@\n-c\n+d\n",
    "@@ -2 +2 @@\n-a\n+b\n@@ -1 +1 @@\n-c\n+d\n",
    "@@ -1,0 +2 @@\n+a\n@@ -1 +3 @@\n-b\n+c\n"
  ])
    expect(parsePatch(patch, maxBytes), patch.slice(0, 100)).toBeUndefined();
});

it("enforces the caller's byte bound, including multibyte source, and the retained-patch bound", () => {
  expect(parseRetainedPatch("@@ -0,0 +1 @@\n+" + "x".repeat(maxBytes))).toBeUndefined();
  const patch = "@@ -0,0 +1 @@\n+界\n";
  expect(parsePatch(patch, Buffer.byteLength(patch))).toBeDefined();
  expect(parsePatch(patch, Buffer.byteLength(patch) - 1)).toBeUndefined();
});
