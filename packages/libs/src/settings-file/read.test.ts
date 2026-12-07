import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it, onTestFinished } from "vite-plus/test";

import { STEP_TIMEOUT_MS } from "../validation/pi-process/index.ts";

it.skipIf(process.platform === "win32")(
  "rejects a configured FIFO without blocking the startup reader",
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "settings-file-fifo-"));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const fifo = join(directory, "settings.json");
    execFileSync("mkfifo", [fifo], { timeout: STEP_TIMEOUT_MS });

    const output = execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
        import { readSettingsFile } from ${JSON.stringify(new URL("./read.ts", import.meta.url).href)};
        if (readSettingsFile(${JSON.stringify(fifo)}) === undefined) process.stdout.write("rejected");
      `
      ],
      { encoding: "utf8", timeout: STEP_TIMEOUT_MS }
    );
    expect(output).toBe("rejected");
  }
);
