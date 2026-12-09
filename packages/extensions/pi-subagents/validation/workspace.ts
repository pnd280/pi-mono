import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { createPiLaunch, createValidationWorkspace } from "@pi-mono/libs/validation/pi-process";

const marker = ".pi-subagents-fixture";

export async function createFixtureWorkspace(
  options: {
    settings?: Record<string, unknown>;
    projectSettings?: Record<string, unknown>;
    earlierExtensions?: string[];
    extensions?: string[];
  } = {}
): Promise<string> {
  return createValidationWorkspace("pi-subagents-", async (directory) => {
    await Promise.all([
      writeFile(join(directory, "work", marker), "disposable subagents workspace\n"),
      writeFile(
        join(directory, "agent", "settings.json"),
        JSON.stringify({
          compaction: { enabled: false, keepRecentTokens: 1 },
          retry: { enabled: false },
          ...options.settings,
          extensions: [
            ...(options.earlierExtensions ?? []),
            fileURLToPath(new URL("../src/index.ts", import.meta.url)),
            fileURLToPath(new URL("./provider.ts", import.meta.url)),
            ...(options.extensions ?? [])
          ]
        })
      )
    ]);

    if (options.projectSettings) {
      await mkdir(join(directory, "work", ".pi"));
      await writeFile(
        join(directory, "work", ".pi", "settings.json"),
        JSON.stringify(options.projectSettings)
      );
    }
  });
}

export async function createFixtureDirectory(directory: string, name: string): Promise<string> {
  const path = join(directory, name);
  await mkdir(path);

  return path;
}

export async function fixtureLaunch(directory: string) {
  if (
    (await readFile(join(directory, "work", marker), "utf8")) !== "disposable subagents workspace\n"
  )
    throw new Error("Create a disposable subagents fixture workspace first.");

  return createPiLaunch({
    directory,
    args: [
      "--provider",
      "subagents-fixture",
      "--model",
      "scripted",
      "--thinking",
      "off",
      "--approve"
    ]
  });
}
