import { fork } from "node:child_process";
import { once } from "node:events";
import type * as fs from "node:fs/promises";
import { open, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { hasErrorCode } from "@pi-mono/utils/errors";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import type { Snapshot } from "../model.ts";
import { recordedAt, session, workspace, failTemporaryClose } from "../test-fixture.ts";
import { FileRepository } from "./repository.ts";

vi.mock("node:fs/promises", { spy: true });

const posixIt = it.runIf(process.platform !== "win32");

let fixture: Awaited<ReturnType<typeof workspace>>;
beforeEach(async () => {
  fixture = await workspace();
});
afterEach(async () => {
  await rm(fixture.directory, { recursive: true, force: true });
});
const add = (text: string) => ({ kind: "add" as const, text, recordedAt });
const create = (options: Partial<Parameters<typeof FileRepository.create>[0]>) =>
  FileRepository.create({
    cwd: fixture.cwd,
    agentDir: fixture.agentDir,
    retention: 250,
    ...options
  });

async function drafts(): Promise<Snapshot> {
  const result = await fixture.repository.read("drafts");

  if (result.status !== "ready") throw new Error(result.message);

  return result;
}

it("does not prune history on opening and applies retention on the next commit", async () => {
  await fixture.repository.mutate("history", add("first"), session());
  await fixture.repository.mutate("history", add("second"), session());
  const lower = await create({ retention: 1 });
  expect(await lower.read("history")).toMatchObject({
    entries: [{ source: { text: "second" } }, { source: { text: "first" } }]
  });
  await lower.mutate("history", add("third"), session());
  expect(await lower.read("history")).toMatchObject({ entries: [{ source: { text: "third" } }] });
});

posixIt(
  "applies private-file and private-directory refusal independently to collections",
  async () => {
    const path = join(fixture.storage, "drafts.json");
    const source = join(fixture.directory, "unrelated");
    await writeFile(source, "not ours", { mode: 0o644 });
    await symlink(source, path);
    expect((await fixture.repository.read("drafts")).status).toBe("unavailable");
    expect((await fixture.repository.read("history")).status).toBe("ready");
    expect(await readFile(source, "utf8")).toBe("not ours");
    expect((await stat(source)).mode & 0o777).toBe(0o644);
    await rm(fixture.storage, { recursive: true });
    await symlink(fixture.cwd, fixture.storage);
    expect((await fixture.repository.read("history")).status).toBe("unavailable");
  }
);

it("never overwrites corruption", async () => {
  const path = join(fixture.storage, "drafts.json");
  expect(await drafts()).toMatchObject({ status: "ready", entries: [] });
  const document = (version: number, cwd: string, entries: unknown) =>
    Buffer.from(JSON.stringify({ version, cwd, entries }));

  const prefix = `{"version":1,"cwd":${JSON.stringify(fixture.realCwd)},"note":"`;

  for (const raw of [
    Buffer.from("{"),
    Buffer.concat([Buffer.from(prefix), Buffer.from([0xff]), Buffer.from('","entries":[]}')]),
    document(2, fixture.realCwd, []),
    document(1, "/wrong", []),
    document(1, fixture.realCwd, null)
  ]) {
    await writeFile(path, raw);
    expect((await fixture.repository.read("drafts")).status).toBe("unavailable");
    expect((await fixture.repository.mutate("drafts", add("new"), session())).status).toBe(
      "failed"
    );
    expect(await readFile(path)).toEqual(raw);
  }
});

it("reports cleanup faults after a commit as warnings on a committed result", async () => {
  const cleanupFault = await create({
    hooks: {
      beforeRename: async () => {
        await writeFile(join(fixture.storage, "drafts.json.lock"), "another owner");
      }
    }
  });
  await failTemporaryClose();
  const result = await cleanupFault.mutate("drafts", add("committed"), session());
  expect(result).toMatchObject({
    status: "committed",
    warnings: [expect.stringContaining("descriptor"), expect.stringContaining("lock cleanup")]
  });
  expect((await drafts()).entries[0]?.source.text).toBe("committed");
});

function worker() {
  const child = fork(
    new URL("../../validation/storage-worker.ts", import.meta.url),
    [fixture.cwd, fixture.agentDir, "child"],
    {
      execArgv: ["--experimental-transform-types", "--disable-warning=ExperimentalWarning"],
      stdio: ["ignore", "ignore", "pipe", "ipc"],
      timeout: STEP_TIMEOUT_MS
    }
  );
  let stderr = "";
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    stderr += chunk;
  });
  const exit = once(child, "close").then(([code, signal]: unknown[]) => ({ code, signal, stderr }));
  const exited = exit.then((result) => {
    throw new Error(`The storage worker exited early: ${JSON.stringify(result)}`);
  });
  exited.catch(() => undefined);
  const message = () =>
    Promise.race([once(child, "message").then(([value]: unknown[]) => value), exited]);

  return { child, exit, message };
}

it("preserves a child process mutation and a parent mutation contending for the lock", async () => {
  const child = worker();
  const { open: realOpen } = await vi.importActual<typeof fs>("node:fs/promises");

  try {
    expect(await child.message()).toBe("ready");
    child.child.send("start");
    expect(await child.message()).toBe("holding");
    const lockPath = join(await realpath(fixture.storage), "drafts.json.lock");
    const contended = Promise.withResolvers<void>();
    vi.mocked(open).mockImplementation(async (...args) => {
      try {
        return await realOpen(...args);
      } catch (error) {
        if (args[0] === lockPath && hasErrorCode(error, "EEXIST")) contended.resolve();
        throw error;
      }
    });
    const parent = await create({ lockTimeoutMs: STEP_TIMEOUT_MS });
    const parentResult = parent.mutate("drafts", add("parent"), session());
    await Promise.race([
      contended.promise,
      parentResult.then(() => {
        throw new Error("The parent mutation settled without contending for the child's lock.");
      })
    ]);
    child.child.send("release");
    expect((await parentResult).status).toBe("committed");
    expect(await child.exit).toEqual({ code: 0, signal: null, stderr: "" });
    const records = (await drafts()).entries
      .map(({ source }) => source)
      .sort((left, right) => left.text.localeCompare(right.text));
    expect(records.map(({ text, recordedAt: time }) => ({ text, time }))).toEqual([
      { text: "child", time: recordedAt },
      { text: "parent", time: recordedAt }
    ]);
    expect(new Set(records.map(({ id }) => id)).size).toBe(2);
  } finally {
    vi.mocked(open).mockImplementation(realOpen);

    if (child.child.exitCode === null && child.child.signalCode === null) {
      child.child.kill();
      await child.exit;
    }
  }
});
