import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { COMPILE_CACHES_ENV } from "./index.ts";

export default async function setup(): Promise<() => Promise<void>> {
  const directory = await mkdtemp(join(tmpdir(), "pi-validation-caches-"));
  for (const name of ["jiti", "node-compile-cache"])
    await mkdir(join(directory, name), { mode: 0o700 });
  process.env[COMPILE_CACHES_ENV] = directory;

  return async () => {
    delete process.env[COMPILE_CACHES_ENV];
    await rm(directory, { recursive: true, force: true });
  };
}
