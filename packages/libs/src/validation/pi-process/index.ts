import { mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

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
    if (caches)
      for (const name of compileCaches)
        await symlink(join(caches, name), join(directory, "tmp", name), "junction");
    await prepare?.(directory);
    ready = true;

    return directory;
  } finally {
    if (!ready) await rm(directory, { recursive: true, force: true });
  }
}

async function resolvePiExecutable(): Promise<string> {
  const packageDirectory = dirname(
    dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent")))
  );
  const manifest: unknown = JSON.parse(
    await readFile(join(packageDirectory, "package.json"), "utf8")
  );
  const parsed = manifestSchema.safeParse(manifest);
  if (!parsed.success) throw new Error("Installed Pi package has no bin.pi executable.");

  return join(packageDirectory, parsed.data.bin.pi);
}

export async function createPiLaunch(options: {
  directory: string;
  args: readonly string[];
  env?: NodeJS.ProcessEnv;
}): Promise<PiLaunch> {
  const { directory } = options;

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
        PI_OFFLINE: "1"
      },
      killSignal: "SIGKILL"
    }
  };
}
