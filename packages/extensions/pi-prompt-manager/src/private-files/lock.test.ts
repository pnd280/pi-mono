import { readFile, unlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vite-plus/test";

import { temporaryDirectory } from "../test-fixture.ts";
import { LockTimeoutError, PrivateFileError } from "./errors.ts";
import { acquireLock } from "./lock.ts";

it.each(["token", "inode"] as const)(
  "never removes a lock whose %s ownership changed",
  async (changed) => {
    const path = join(await temporaryDirectory("owned-lock-test-"), "data.lock");
    const lock = await acquireLock(path, {
      signal: new AbortController().signal,
      timeoutMs: 2000
    });
    let token = await readFile(path, "utf8");

    if (changed === "inode") await unlink(path);
    else token = "another owner's token";
    await writeFile(path, token, { mode: 0o600 });
    await expect(lock.release()).rejects.toBeInstanceOf(PrivateFileError);
    expect(await readFile(path, "utf8")).toBe(token);
  }
);

it("uses the caller deadline without stealing old locks and cancels waits without leaving artifacts", async () => {
  const path = join(await temporaryDirectory("owned-lock-timeout-"), "data.lock");
  const controller = new AbortController();
  const lock = await acquireLock(path, { signal: controller.signal, timeoutMs: 0 });

  try {
    const token = await readFile(path, "utf8");
    await utimes(path, new Date(0), new Date(0));
    await expect(
      acquireLock(path, { signal: controller.signal, timeoutMs: 0 })
    ).rejects.toBeInstanceOf(LockTimeoutError);
    const pending = acquireLock(path, { signal: controller.signal, timeoutMs: 10000 });
    const cancelled = expect(pending).rejects.toThrow();
    controller.abort();
    await cancelled;
    expect(await readFile(path, "utf8")).toBe(token);
  } finally {
    await lock.release();
  }
});
