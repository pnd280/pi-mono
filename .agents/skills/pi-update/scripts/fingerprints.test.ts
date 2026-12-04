import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, expect, it } from "vite-plus/test";

import { STEP_TIMEOUT_MS } from "../../../../packages/libs/src/validation/pi-process/index.ts";
import { fingerprintProbe } from "./fingerprints.ts";

let workspace: string | undefined;

afterEach(() => {
  if (workspace) rmSync(workspace, { recursive: true, force: true });
  workspace = undefined;
});

it("builds a probe with only its explicit extension and an allow-listed environment", () => {
  const parentEnv = Object.freeze({
    PATH: "/system/bin",
    SystemRoot: "C:\\Windows",
    HOME: "/personal/home",
    USERPROFILE: "C:\\Users\\personal",
    PI_CODING_AGENT_DIR: "/personal/agent",
    OPENAI_API_KEY: "dummy-openai-key",
    ANTHROPIC_API_KEY: "dummy-anthropic-key",
    AWS_PROFILE: "personal",
    GOOGLE_APPLICATION_CREDENTIALS: "/personal/credentials.json",
    NODE_OPTIONS: "--import=/personal/extension.mjs",
    PI_OFFLINE: "0"
  });
  const probe = fingerprintProbe({
    cli: "/installed/cli.js",
    extension: "/explicit/fingerprints.ts",
    home: "/isolated",
    parentEnv
  });

  expect(probe.args).toEqual([
    "/installed/cli.js", "--no-extensions", "-e", "/explicit/fingerprints.ts", "--help"
  ]);
  expect(probe.cwd).toBe("/isolated");
  expect(probe.env).toEqual({
    PATH: "/system/bin",
    SystemRoot: "C:\\Windows",
    HOME: "/isolated",
    USERPROFILE: "/isolated",
    PI_CODING_AGENT_DIR: join("/isolated", "agent"),
    PI_OFFLINE: "1"
  });
});

it.each([
  { source: "a link to a directory", target: "folder", error: "EISDIR" },
  { source: "a dangling link", target: "missing.ts", error: "ENOENT" }
])("fails the scan when a listed source file is $source", ({ target, error }) => {
  workspace = mkdtempSync(join(tmpdir(), "pi-fingerprints-scan-"));
  execFileSync("git", ["init", "--quiet"], { cwd: workspace, timeout: STEP_TIMEOUT_MS });
  mkdirSync(join(workspace, "packages", "folder"), { recursive: true });
  symlinkSync(target, join(workspace, "packages", "unreadable.ts"));

  const scan = spawnSync(process.execPath, [fileURLToPath(new URL("fingerprints.ts", import.meta.url))], {
    cwd: workspace,
    encoding: "utf8",
    timeout: STEP_TIMEOUT_MS
  });

  expect(scan.status).toBeGreaterThan(0);
  expect(scan.stderr).toContain(error);
});
