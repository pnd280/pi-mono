import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { createPiLaunch, STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";

export async function runPi(directory: string, provider: string, args: string[]) {
  const launch = await createPiLaunch({
    directory,
    args: [
      "--no-extensions",
      "--no-skills",
      "--no-themes",
      "--no-prompt-templates",
      "--no-context-files",
      "--no-tools",
      "-e",
      fileURLToPath(new URL("../index.ts", import.meta.url)),
      "-e",
      fileURLToPath(new URL(provider, import.meta.url)),
      "--print",
      ...args
    ]
  });
  const execution = promisify(execFile)(launch.command, launch.args, {
    ...launch.options,
    timeout: STEP_TIMEOUT_MS
  });
  execution.child.stdin?.end();

  return execution;
}
