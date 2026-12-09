import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createReadToolDefinition } from "@earendil-works/pi-coding-agent";
import { createToolContext } from "@pi-mono/libs/validation/tool-context";
import { expect, it, onTestFinished } from "vite-plus/test";

import { createSelectiveReadTool } from "../src/tool.ts";

it("forwards the caller's abort signal to Pi's native read", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pi-read-"));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, "file.ts"), "alpha\nbeta\n");
  const base = createReadToolDefinition(directory);
  const native = base.execute.bind(base);
  const received: (AbortSignal | undefined)[] = [];

  base.execute = (id, params, signal, ...rest) => {
    received.push(signal);

    return native(id, params, signal, ...rest);
  };

  const tool = createSelectiveReadTool(base);
  const controller = new AbortController();
  controller.abort();

  const ctx = await createToolContext(directory);

  await expect(
    tool.execute(
      "read",
      { path: "file.ts", selection: { startLine: 1 } },
      controller.signal,
      undefined,
      ctx
    )
  ).rejects.toThrow(/abort/iu);
  expect(received).toEqual([controller.signal]);
});
