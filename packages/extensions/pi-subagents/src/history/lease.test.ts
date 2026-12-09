import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { WriterLease } from "./lease.ts";

vi.mock("node:fs/promises", { spy: true });

const directories: string[] = [];

afterEach(async () => {
  vi.resetAllMocks();
  for (const directory of directories.splice(0))
    await fs.rm(directory, { recursive: true, force: true });
});

test("a contender does not remove a lease replaced while it checks the old processes", async () => {
  const directory = await fs.mkdtemp(join(tmpdir(), "pi-subagents-lease-"));
  directories.push(directory);
  const file = join(directory, "child.jsonl");
  const first = await WriterLease.acquire(file, [2147483647]);
  const [name] = await fs.readdir(`${file}.lease`);
  const path = join(`${file}.lease`, name!);
  const handle = await fs.open(path, "r");
  const before = await handle.stat();
  vi.spyOn(handle, "stat").mockImplementationOnce(async () => {
    await first.add(process.pid);

    return before;
  });
  vi.mocked(fs.open).mockResolvedValueOnce(handle);

  await expect(WriterLease.acquire(file, [process.pid])).rejects.toThrow(
    "Task is running in another process"
  );
  expect(await fs.readFile(path, "utf8")).toContain(String(process.pid));
  await first.release();
});

test("a release that cannot remove its entry blocks no later acquire in the same process", async () => {
  const directory = await fs.mkdtemp(join(tmpdir(), "pi-subagents-lease-"));
  directories.push(directory);
  const file = join(directory, "child.jsonl");
  const leases = `${file}.lease`;
  const first = await WriterLease.acquire(file, [process.pid]);
  vi.mocked(fs.unlink).mockRejectedValueOnce(
    Object.assign(new Error("EPERM: operation not permitted"), { code: "EPERM" })
  );
  await expect(first.release()).rejects.toThrow("EPERM");
  expect(await fs.readdir(leases)).toHaveLength(1);

  const second = await WriterLease.acquire(file, [process.pid]);
  expect(await fs.readdir(leases)).toHaveLength(1);
  await expect(WriterLease.acquire(file, [process.pid])).rejects.toThrow(
    "Task is running in another process"
  );
  await second.release();
  await expect(fs.readdir(leases)).rejects.toThrow("ENOENT");
});

const exec = promisify(execFile);

async function leaseEntry(): Promise<{ file: string; leases: string; holder: string }> {
  const directory = await fs.mkdtemp(join(tmpdir(), "pi-subagents-lease-"));
  directories.push(directory);
  const file = join(directory, "child.jsonl");
  const leases = `${file}.lease`;
  await fs.mkdir(leases);

  return { file, leases, holder: join(leases, "holder") };
}

test("rejects an oversized lease entry and keeps it", async () => {
  const { file, leases, holder } = await leaseEntry();
  const bytes = "2147483647".padStart(1025, "0");
  await fs.writeFile(holder, bytes);

  await expect(WriterLease.acquire(file, [process.pid])).rejects.toThrow(
    "Task is running in another process"
  );
  expect(await fs.readdir(leases)).toEqual(["holder"]);
  expect(await fs.readFile(holder, "utf8")).toBe(bytes);
});

test.skipIf(process.platform === "win32")(
  "rejects a FIFO lease entry without blocking and keeps it",
  async () => {
    const { file, leases, holder } = await leaseEntry();
    await exec("mkfifo", [holder], { timeout: STEP_TIMEOUT_MS });

    await exec(
      process.execPath,
      [
        "--experimental-transform-types",
        "--input-type=module",
        "-e",
        `import assert from "node:assert/strict";
     import { WriterLease } from ${JSON.stringify(new URL("./lease.ts", import.meta.url).href)};
     await assert.rejects(WriterLease.acquire(${JSON.stringify(file)}, [process.pid]), {
       message: "Task is running in another process"
     });`
      ],
      { timeout: STEP_TIMEOUT_MS, killSignal: "SIGKILL" }
    );
    expect(await fs.readdir(leases)).toEqual(["holder"]);
    expect((await fs.lstat(holder)).isFIFO()).toBe(true);
  }
);
