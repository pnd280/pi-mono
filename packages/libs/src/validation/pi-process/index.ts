import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { findPackageJSON } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { z } from "zod";

export { isolateEnvironment } from "./environment.ts";

const manifestSchema = z.object({ bin: z.object({ pi: z.string().min(1) }) });

export type PiLaunch = {
  command: string;
  args: string[];
  options: { cwd: string; env: NodeJS.ProcessEnv; killSignal: NodeJS.Signals };
};

export const STEP_TIMEOUT_MS = 60_000;

const compileCaches = ["jiti", "node-compile-cache"];

export const COMPILE_CACHES_ENV = "PI_MONO_VALIDATION_COMPILE_CACHES";

export async function createCompileCaches(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "pi-validation-caches-"));
  let ready = false;

  try {
    for (const name of compileCaches) await mkdir(join(directory, name), { mode: 0o700 });
    ready = true;

    return directory;
  } finally {
    if (!ready) await rm(directory, { recursive: true, force: true });
  }
}

export async function createValidationWorkspace(
  prefix: string,
  prepare?: (directory: string) => Promise<void>
): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), prefix));
  let ready = false;

  try {
    for (const name of ["work", "home", "agent", "tmp"])
      await mkdir(join(directory, name), { mode: 0o700 });
    const caches = process.env[COMPILE_CACHES_ENV];
    if (caches) await symlink(join(caches, "jiti"), join(directory, "tmp", "jiti"), "junction");
    await prepare?.(directory);
    ready = true;

    return directory;
  } finally {
    if (!ready) await rm(directory, { recursive: true, force: true });
  }
}

const fullscreenIntroSettings = { radiusIntroShown: true };

export async function writeFixtureSettings(
  directory: string,
  settings: Record<string, unknown>
): Promise<void> {
  await writeFile(
    join(directory, "agent", "settings.json"),
    JSON.stringify({ ...settings, ...fullscreenIntroSettings }),
    { mode: 0o600 }
  );
}

async function resolvePiExecutable(): Promise<string> {
  const found = findPackageJSON("@earendil-works/pi-coding-agent", import.meta.url);
  if (found === undefined) throw new Error("Pi package lookup returned no manifest path.");
  const manifestPath = await realpath(found);
  const manifest: unknown = JSON.parse(await readFile(manifestPath, "utf8"));
  const parsed = manifestSchema.safeParse(manifest);
  if (!parsed.success) throw new Error("Installed Pi package has no bin.pi executable.");

  return join(dirname(manifestPath), parsed.data.bin.pi);
}

export async function createPiLaunch(options: {
  directory: string;
  args: readonly string[];
  env?: NodeJS.ProcessEnv;
}): Promise<PiLaunch> {
  const { directory } = options;
  const caches = process.env[COMPILE_CACHES_ENV];

  return {
    command: process.execPath,
    args: [await resolvePiExecutable(), ...options.args],
    options: {
      cwd: join(directory, "work"),
      env: {
        PATH: process.env.PATH,
        TERM: process.env.TERM ?? "xterm-256color",
        COLORTERM: process.env.COLORTERM,
        LANG: process.env.LANG ?? "en_US.UTF-8",
        SystemRoot: process.env.SystemRoot,
        ...options.env,
        HOME: join(directory, "home"),
        USERPROFILE: join(directory, "home"),
        TMPDIR: join(directory, "tmp"),
        TMP: join(directory, "tmp"),
        TEMP: join(directory, "tmp"),
        PI_CODING_AGENT_DIR: join(directory, "agent"),
        PI_OFFLINE: "1",
        ...(caches && !options.env?.NODE_COMPILE_CACHE
          ? { NODE_COMPILE_CACHE: join(caches, "node-compile-cache") }
          : {})
      },
      killSignal: "SIGKILL"
    }
  };
}
