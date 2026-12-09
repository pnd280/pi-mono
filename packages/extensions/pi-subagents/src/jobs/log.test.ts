import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { afterEach, test } from "vite-plus/test";

const exec = promisify(execFile);
const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0))
    await fs.rm(directory, { recursive: true, force: true });
});

const changed = { message: "Job log changed while it was opened" };

const swaps = [
  { kind: "regular file", error: changed },
  { kind: "symbolic link to the checked file", error: { code: "ELOOP" } },
  { kind: "FIFO", error: changed }
] as const;

async function swap(kind: (typeof swaps)[number]["kind"]): Promise<{ log: string; other: string }> {
  const directory = await fs.mkdtemp(join(tmpdir(), "pi-subagents-log-"));
  directories.push(directory);
  const log = join(directory, "job.log");
  const other = join(directory, "other.log");
  const header = `${JSON.stringify({ type: "pi-subagents.job-log", omitted_bytes: 0 })}\n`;
  await fs.writeFile(log, `${header}Job output\n`);
  if (kind === "regular file") await fs.writeFile(other, `${header}Other output\n`);
  if (kind === "FIFO") await exec("mkfifo", [other], { timeout: STEP_TIMEOUT_MS });

  if (kind === "symbolic link to the checked file") {
    const checked = join(directory, "checked.log");
    await fs.link(log, checked);
    await fs.symlink(checked, other);
  }

  return { log, other };
}

test.skipIf(process.platform === "win32")(
  "refuses a regular file, a symbolic link, or a FIFO that replaced the log path after the check, without blocking",
  async () => {
    const cases = await Promise.all(
      swaps.map(async ({ kind, error }) => ({ kind, error, ...(await swap(kind)) }))
    );

    await exec(
      process.execPath,
      [
        "--experimental-transform-types",
        "--input-type=module",
        "-e",
        `import assert from "node:assert/strict";
     import { syncBuiltinESMExports } from "node:module";
     const { readLogTail } = await import(${JSON.stringify(new URL("./log.ts", import.meta.url).href)});
     const promises = process.getBuiltinModule("node:fs/promises");
     const { lstat, rename } = promises;
     for (const { kind, error, log, other } of ${JSON.stringify(cases)}) {
       promises.lstat = async (...args) => {
         promises.lstat = lstat;
         syncBuiltinESMExports();
         const entry = await lstat(...args);
         await rename(other, log);
         return entry;
       };
       syncBuiltinESMExports();
       await assert.rejects(readLogTail(log), error, kind);
     }`
      ],
      { timeout: STEP_TIMEOUT_MS, killSignal: "SIGKILL" }
    );
  }
);
