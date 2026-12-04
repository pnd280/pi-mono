import { access, rm, stat } from "node:fs/promises";
import { join } from "node:path";

import { expect, it, vi } from "vite-plus/test";

import {
  COMPILE_CACHES_ENV,
  createPiLaunch,
  createValidationWorkspace,
  isolateEnvironment
} from "./index.ts";

it("creates private fixture directories and prepares credential-free offline Pi launches and in-process environments", async () => {
  const directory = await createValidationWorkspace("pi-libs-validation-");
  vi.stubEnv("ANTHROPIC_API_KEY", "must-not-inherit");
  vi.stubEnv("HOME", "/must-not-use");
  vi.stubEnv("PI_CODING_AGENT_DIR", "/must-not-use/agent");
  vi.stubEnv("SSH_CONNECTION", "must-not-inherit");
  vi.stubEnv("DISPLAY", ":must-not-inherit");

  try {
    for (const name of ["", "work", "home", "agent", "tmp"]) {
      const info = await stat(join(directory, name));
      expect(info.isDirectory()).toBe(true);
      if (process.platform !== "win32") expect(info.mode & 0o777).toBe(0o700);
    }

    const args = ["--offline", "--no-session", "--no-extensions", "--print"];
    const launch = await createPiLaunch({
      directory,
      args,
      env: {
        PATH: "/fixture/bin",
        DISPLAY: ":fixture",
        HOME: "/override-refused",
        USERPROFILE: "/override-refused",
        TMPDIR: "/override-refused",
        TMP: "/override-refused",
        TEMP: "/override-refused",
        PI_CODING_AGENT_DIR: "/override-refused",
        PI_OFFLINE: "0"
      }
    });
    expect(launch.command).toBe(process.execPath);
    await access(launch.args[0]!);
    expect(launch.args.slice(1)).toEqual(args);
    expect(launch.options.cwd).toBe(join(directory, "work"));
    expect(launch.options.env).toMatchObject({
      PATH: "/fixture/bin",
      DISPLAY: ":fixture",
      HOME: join(directory, "home"),
      USERPROFILE: join(directory, "home"),
      TMPDIR: join(directory, "tmp"),
      TMP: join(directory, "tmp"),
      TEMP: join(directory, "tmp"),
      PI_CODING_AGENT_DIR: join(directory, "agent"),
      PI_OFFLINE: "1"
    });
    expect(launch.options.env).not.toHaveProperty("ANTHROPIC_API_KEY");
    expect(launch.options.env).not.toHaveProperty("SSH_CONNECTION");
    const defaults = await createPiLaunch({ directory, args: [] });
    expect(defaults.options.env).not.toHaveProperty("DISPLAY");

    isolateEnvironment(directory);
    expect(process.env).not.toHaveProperty("ANTHROPIC_API_KEY");
    expect(process.env).not.toHaveProperty("SSH_CONNECTION");
    expect(process.env).toMatchObject({
      HOME: join(directory, "home"),
      USERPROFILE: join(directory, "home"),
      PI_CODING_AGENT_DIR: join(directory, "agent"),
      PI_OFFLINE: "1"
    });
  } finally {
    vi.unstubAllEnvs();
    await rm(directory, { recursive: true, force: true });
  }
});

it("hands an explicit NODE_COMPILE_CACHE to Pi instead of the shared default", async () => {
  vi.stubEnv(COMPILE_CACHES_ENV, "/shared-caches");

  try {
    const isolated = await createPiLaunch({
      directory: "/workspace",
      args: [],
      env: { NODE_COMPILE_CACHE: "/isolated-cache" }
    });
    expect(isolated.options.env.NODE_COMPILE_CACHE).toBe("/isolated-cache");
  } finally {
    vi.unstubAllEnvs();
  }
});
