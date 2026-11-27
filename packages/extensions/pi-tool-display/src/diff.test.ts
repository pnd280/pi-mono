import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { expect, it } from "vite-plus/test";

import { createBoundedPatch } from "./bounded-diff/index.ts";
import { creationPatch, parseRetainedPatch, sameRetainedHunks } from "./diff.ts";

it("rejects retained patches exceeding the persistence bound", () => {
  expect(parseRetainedPatch("@@ -0,0 +1 @@\n+" + "x".repeat(128 * 1024))).toBeUndefined();
});

// Replay derives a write creation from its content when the call entry omits the patch.
it.each([
  "",
  "line",
  "crlf\r\nlines\r\n",
  "bare\rreturn\n",
  "\n\n",
  "\uFEFFbom\n",
  "unpaired \uD800 surrogate\n",
  "- minus\n+ plus\n@@ marker\n\\ backslash\n"
])("derives the observed creation patch from content %j", async (content) => {
  const observed = await createBoundedPatch({
    path: "/work/file",
    before: "",
    // File mutations observe content as Node writes it.
    after: Buffer.from(content, "utf8").toString("utf8"),
    maxSourceBytes: 8 * 1024 * 1024,
    maxPatchBytes: 128 * 1024,
    maxEditLength: 2000,
    contextLines: 3,
    // The deadline is wall-clock time that suite load can exceed.
    timeoutMs: STEP_TIMEOUT_MS
  });
  expect(observed.status).toBe("ready");
  if (observed.status !== "ready") return;
  expect(sameRetainedHunks(observed.patch, creationPatch(content))).toBe(true);
  expect(sameRetainedHunks(observed.patch, creationPatch(`${content}x`))).toBe(false);
});
