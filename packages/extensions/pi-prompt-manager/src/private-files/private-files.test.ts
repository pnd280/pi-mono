import { execFile } from "node:child_process";
import { appendFileSync } from "node:fs";
import type * as fs from "node:fs/promises";
import {
  chmod,
  link,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  symlink,
  unlink,
  utimes,
  writeFile
} from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { temporaryDirectory } from "../test-fixture.ts";
import { atomicReplace } from "./atomic.ts";
import { LockTimeoutError, PrivateFileError, ReadLimitError } from "./errors.ts";
import { WriteLifetime } from "./lifetime.ts";
import { acquireLock } from "./lock.ts";
import { boundedRead, checkHandle } from "./privacy.ts";
import { privateScopedDirectory, resolveDirectoryScope } from "./scoped-directory.ts";
import { PrivateFileTransactions, type PrivateTransactionOptions } from "./transaction.ts";

vi.mock("node:fs/promises", { spy: true });

const posixIt = it.runIf(process.platform !== "win32");

const run = promisify(execFile);
const bounded = { timeout: STEP_TIMEOUT_MS };
const directory = () => temporaryDirectory("private-files-test-");

afterEach(() => {
  vi.restoreAllMocks();
});

it("honors caller byte limits, including empty and missing files, and preserves exact bytes", async () => {
  const path = join(await directory(), "data");
  expect(await boundedRead(path, 0)).toBeUndefined();
  await writeFile(path, "");
  expect(await boundedRead(path, 0)).toEqual(Buffer.alloc(0));
  const bytes = Buffer.from(" \r\n界😀\0");
  await writeFile(path, bytes);
  expect(await boundedRead(path, bytes.length)).toEqual(bytes);
  await expect(boundedRead(path, bytes.length - 1)).rejects.toBeInstanceOf(ReadLimitError);
  expect(await readFile(path)).toEqual(bytes);
  appendFileSync(path, "!");
  vi.mocked(open).mockImplementationOnce(async (...args) => {
    const handle = await open(...args);
    const realStat = handle.stat.bind(handle);
    vi.spyOn(handle, "stat").mockImplementation(async () =>
      Object.assign(await realStat(), { size: bytes.length })
    );

    return handle;
  });
  await expect(boundedRead(path, bytes.length)).rejects.toBeInstanceOf(ReadLimitError);
});

posixIt.for([symlink, link])(
  "refuses a final-path link without changing the shared file (%o)",
  async (create) => {
    const root = await directory();
    const path = join(root, "data");
    const source = join(root, "unrelated");
    const bytes = Buffer.from("unrelated link source\0");
    await writeFile(source, bytes);
    await chmod(source, 0o640);
    await create(source, path);

    await expect(boundedRead(path, bytes.length)).rejects.toBeInstanceOf(PrivateFileError);

    if (create === link) {
      const handle = await open(path, "r");

      try {
        await expect(checkHandle(handle)).rejects.toBeInstanceOf(PrivateFileError);
      } finally {
        await handle.close();
      }
    }

    expect(await readFile(source)).toEqual(bytes);
    expect((await stat(source)).mode & 0o777).toBe(0o640);
  }
);

posixIt("refuses a nonregular file before opening it", async () => {
  const path = join(await directory(), "data");
  await run("mkfifo", ["-m", "600", path], bounded);

  await expect(boundedRead(path, 100)).rejects.toBeInstanceOf(PrivateFileError);

  expect(vi.mocked(open).mock.calls.map(([target]) => target)).not.toContain(path);
});

it.runIf(process.platform === "linux")(
  "keeps inherited and broadened POSIX ACL access ineffective without changing file bytes",
  async () => {
    const root = await directory();
    const path = join(root, "data");
    const bytes = " private ACL contents\0";
    const unrelatedUid = (process.getuid?.() ?? 1000) + 1;
    const acl = async () => (await run("getfacl", ["-cpn", path], bounded)).stdout;
    await run("setfacl", ["-d", "-m", `u:${unrelatedUid}:rw`, root], bounded);

    await atomicReplace(path, bytes);
    const inherited = await acl();
    expect(inherited).toContain(`user:${unrelatedUid}:rw-`);
    expect(inherited).toContain("mask::---");

    await run("setfacl", ["-m", `u:${unrelatedUid}:rw,m::rw`, path], bounded);
    expect(await acl()).toContain("mask::rw-");
    expect((await boundedRead(path, 100))?.toString()).toBe(bytes);
    const repaired = await acl();
    expect(repaired).toContain(`user:${unrelatedUid}:rw-`);
    expect(repaired).toContain("mask::---");
    expect(await readFile(path, "utf8")).toBe(bytes);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
  }
);

posixIt.for([false, true])(
  "checks descriptor ownership before permission repair (directory: %s)",
  async (isDirectory) => {
    const path = join(await directory(), "owner-check");
    if (isDirectory) await mkdir(path, { mode: 0o755 });
    else await writeFile(path, "untouched", { mode: 0o644 });
    const mode = (await stat(path)).mode & 0o777;
    const handle = await open(path, "r");

    try {
      const uid = (await handle.stat()).uid;
      vi.spyOn(process, "getuid").mockReturnValue(uid + 1);
      await expect(checkHandle(handle, isDirectory)).rejects.toBeInstanceOf(PrivateFileError);
      expect((await handle.stat()).mode & 0o777).toBe(mode);
    } finally {
      await handle.close();
    }
  }
);

it.runIf(process.platform !== "win32")(
  "preserves bytes before rename and commits exact text privately",
  async () => {
    const root = await directory();
    const path = join(root, "notes");

    const beforeCommit = async () => {
      expect(await readFile(path, "utf8")).toBe("original");
      throw new Error("injected fault");
    };

    await writeFile(path, "original");

    for (const hooks of [{ beforeWrite: beforeCommit }, { beforeRename: beforeCommit }]) {
      await expect(atomicReplace(path, "uncommitted", hooks)).rejects.toThrow("injected");
      expect(await readFile(path, "utf8")).toBe("original");
      expect(await readdir(root)).toEqual(["notes"]);
    }

    const text = " \r\n界😀\0tail\n";
    await atomicReplace(path, text);
    expect(await readFile(path, "utf8")).toBe(text);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(await readdir(root)).toEqual(["notes"]);
  }
);

it.each(["token", "inode"] as const)(
  "never removes a lock whose %s ownership changed",
  async (changed) => {
    const path = join(await directory(), "data.lock");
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

it("times out without reclaiming an abandoned lock", async () => {
  const path = join(await directory(), "data.lock");
  await writeFile(path, "abandoned-token", { mode: 0o600 });
  await utimes(path, new Date(0), new Date(0));

  await expect(
    acquireLock(path, { signal: new AbortController().signal, timeoutMs: 0 })
  ).rejects.toBeInstanceOf(LockTimeoutError);

  expect(await readFile(path, "utf8")).toBe("abandoned-token");
});

it("without owner IDs, stores only inside the user profile and keeps its permissions", async () => {
  const root = await directory();
  const getuid = Object.getOwnPropertyDescriptor(process, "getuid");
  const posix = process.platform !== "win32";

  try {
    const profile = join(root, "profile");
    const outside = `${profile}-other`;
    const agent = join(profile, "agent");
    await mkdir(agent, { recursive: true });
    await mkdir(outside);
    await symlink(outside, join(profile, "link"), "junction");
    await symlink(outside, join(agent, "escape"), "junction");
    vi.stubEnv("HOME", profile);
    vi.stubEnv("USERPROFILE", profile);
    Object.defineProperty(process, "getuid", { value: undefined, configurable: true });

    for (const storage of [outside, join(profile, "link")])
      await expect(
        privateScopedDirectory({ root: storage, namespace: "extension", key: "scope" })
      ).rejects.toThrow(
        new PrivateFileError("On Windows, private storage must be inside the user profile.")
      );
    await expect(
      privateScopedDirectory({ root: agent, namespace: "escape", key: "scope" })
    ).rejects.toThrow();
    expect(await readdir(outside)).toEqual([]);

    const namespace = join(agent, "extension");
    await mkdir(namespace, { recursive: true });
    await chmod(namespace, 0o755);
    const scoped = await privateScopedDirectory({
      root: agent,
      namespace: "extension",
      key: "scope"
    });
    const path = join(scoped, "data");
    await writeFile(path, "old");
    await chmod(path, 0o644);
    expect((await boundedRead(path, 100))?.toString()).toBe("old");

    if (posix) {
      expect((await stat(namespace)).mode & 0o777).toBe(0o755);
      expect((await stat(path)).mode & 0o777).toBe(0o644);
    }

    const scope = new WriteLifetime();
    const result = await new PrivateFileTransactions().run("data", {
      path: async () => path,
      scope,
      maxReadBytes: 100,
      timeoutMs: STEP_TIMEOUT_MS,
      update: (raw) => ({ status: "replace", content: "new", value: raw?.toString() })
    });
    await scope.dispose();
    expect(result).toMatchObject({ status: "committed", value: "old", cleanupErrors: [] });
    expect((await boundedRead(path, 100))?.toString()).toBe("new");
  } finally {
    if (getuid) Object.defineProperty(process, "getuid", getuid);
    else delete (process as { getuid?: unknown }).getuid;
    vi.unstubAllEnvs();
  }
});

it.runIf(process.platform !== "win32")(
  "confines private children beneath a trusted root",
  async () => {
    const root = await directory();

    const cwd = join(root, "work");
    await mkdir(cwd);
    const scope = await resolveDirectoryScope(cwd);
    const rootAlias = join(root, "root-alias");
    await symlink(root, rootAlias);
    const options = { root: rootAlias, namespace: "extension", key: scope.key };
    const scoped = await privateScopedDirectory(options);
    expect(scoped).toBe(join(await realpath(root), "extension", scope.key));
    expect((await stat(scoped)).mode & 0o777).toBe(0o700);
    await rm(scoped, { recursive: true });
    await symlink(cwd, scoped);
    await expect(privateScopedDirectory(options)).rejects.toThrow();
  }
);

it("reads under the lock and leaves data intact after a failed or unchanged update", async () => {
  const root = await directory();
  const path = join(root, "data");
  await writeFile(path, "original", { mode: 0o600 });
  const scope = new WriteLifetime();
  const transactions = new PrivateFileTransactions();
  const locked: string[][] = [];
  const { open: realOpen } = await vi.importActual<typeof fs>("node:fs/promises");
  vi.mocked(open).mockImplementation(async (...args) => {
    if (args[0] === path) locked.push((await readdir(root)).sort());

    return realOpen(...args);
  });
  const options = {
    path: async () => path,
    scope,
    maxReadBytes: 100,
    timeoutMs: STEP_TIMEOUT_MS
  } satisfies Omit<PrivateTransactionOptions<string>, "update">;

  const failed = await transactions.run("data", {
    ...options,
    update() {
      throw new Error("invalid document");
    }
  });
  const unchanged = await transactions.run("data", {
    ...options,
    update: (raw) => ({ status: "unchanged", value: String(raw) })
  });
  await scope.dispose();

  expect(locked).toEqual([
    ["data", "data.lock"],
    ["data", "data.lock"]
  ]);
  expect(failed.status).toBe("failed");
  expect(unchanged).toMatchObject({ status: "unchanged", value: "original", cleanupErrors: [] });
  expect(await readFile(path, "utf8")).toBe("original");
  expect(await readdir(root)).toEqual(["data"]);
});
