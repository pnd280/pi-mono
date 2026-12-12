import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  createPiLaunch,
  createValidationWorkspace,
  writeFixtureSettings
} from "@pi-mono/libs/validation/pi-process";

export async function createFixtureWorkspace(
  options: {
    settings?: Record<string, unknown>;
    projectSettings?: Record<string, unknown>;
    earlierExtensions?: string[];
    extensions?: string[];
  } = {}
): Promise<string> {
  return createValidationWorkspace("pi-subagents-", async (directory) => {
    await writeFixtureSettings(directory, {
      compaction: { enabled: false, keepRecentTokens: 1 },
      retry: { enabled: false },
      ...options.settings,
      extensions: [
        ...(options.earlierExtensions ?? []),
        fileURLToPath(new URL("../src/index.ts", import.meta.url)),
        fileURLToPath(new URL("./provider.ts", import.meta.url)),
        ...(options.extensions ?? [])
      ]
    });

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
