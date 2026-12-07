import { chmod, mkdir, readdir, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { expect, it, vi } from "vite-plus/test";

import { temporaryDirectory } from "../test-fixture.ts";
import { PrivateFileError } from "./errors.ts";
import { WriteLifetime } from "./lifetime.ts";
import { boundedRead } from "./privacy.ts";
import { privateScopedDirectory, resolveDirectoryScope } from "./scoped-directory.ts";
import { PrivateFileTransactions } from "./transaction.ts";

it("without owner IDs, stores only inside the user profile and keeps its permissions", async () => {
  const root = await temporaryDirectory("scoped-directory-profile-");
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
    const directory = await privateScopedDirectory({
      root: agent,
      namespace: "extension",
      key: "scope"
    });
    const path = join(directory, "data");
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
    const root = await temporaryDirectory("scoped-directory-");

    const cwd = join(root, "work");
    await mkdir(cwd);
    const scope = await resolveDirectoryScope(cwd);
    const rootAlias = join(root, "root-alias");
    await symlink(root, rootAlias);
    const options = { root: rootAlias, namespace: "extension", key: scope.key };
    const directory = await privateScopedDirectory(options);
    expect(directory).toBe(join(await realpath(root), "extension", scope.key));
    expect((await stat(directory)).mode & 0o777).toBe(0o700);
    await rm(directory, { recursive: true });
    await symlink(cwd, directory);
    await expect(privateScopedDirectory(options)).rejects.toThrow();
  }
);
