import * as fs from "node:fs";
import * as fsp from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as timers from "node:timers/promises";

import { expect, it, onTestFinished, vi } from "vite-plus/test";

import { renameWithRetry, renameWithRetrySync } from "./index.ts";

vi.mock("node:fs", { spy: true });
vi.mock("node:fs/promises", { spy: true });
vi.mock("node:timers/promises", { spy: true });

const variants = [
  renameWithRetry,
  async (source: string, target: string) => renameWithRetrySync(source, target)
];

async function expectBothKept(directory: string, error: Error) {
  for (const run of variants) {
    const source = join(directory, "source");
    const target = join(directory, "target");
    fs.writeFileSync(source, "new");
    fs.writeFileSync(target, "old");
    await expect(run(source, target)).rejects.toBe(error);
    expect(fs.readFileSync(target, "utf8")).toBe("old");
    expect(fs.readFileSync(source, "utf8")).toBe("new");
  }
}

function failRenames(code: string) {
  const directory = fs.mkdtempSync(join(tmpdir(), "file-rename-"));
  onTestFinished(() => {
    vi.restoreAllMocks();
    vi.resetAllMocks();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const error = Object.assign(new Error(code), { code });

  const fail = () => {
    throw error;
  };

  vi.mocked(fsp.rename).mockImplementation(fail);
  vi.mocked(fs.renameSync).mockImplementation(fail);

  return { directory, error };
}

function stubWindows() {
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  if (!platform) throw new Error("process.platform must be a property.");
  Object.defineProperty(process, "platform", { ...platform, value: "win32" });
  onTestFinished(() => {
    Object.defineProperty(process, "platform", platform);
  });
}

it("keeps the old destination and the source when a rename fails permanently", async () => {
  stubWindows();
  const { directory, error } = failRenames("EISDIR");

  await expectBothKept(directory, error);

  expect(fsp.rename).toHaveBeenCalledOnce();
  expect(fs.renameSync).toHaveBeenCalledOnce();
});

it("keeps the old destination and the source when Windows EBUSY retries run out", async () => {
  stubWindows();
  const { directory, error } = failRenames("EBUSY");
  vi.mocked(timers.setTimeout).mockResolvedValue(undefined);
  const wait = vi.spyOn(Atomics, "wait").mockReturnValue("timed-out");

  await expectBothKept(directory, error);

  expect(fsp.rename).toHaveBeenCalledTimes(10);
  expect(fs.renameSync).toHaveBeenCalledTimes(10);
  expect(timers.setTimeout).toHaveBeenCalledTimes(9);
  expect(wait).toHaveBeenCalledTimes(9);
});
