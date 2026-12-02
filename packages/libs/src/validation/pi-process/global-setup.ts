import { rm } from "node:fs/promises";

import { COMPILE_CACHES_ENV, createCompileCaches } from "./index.ts";

export default async function setup(): Promise<() => Promise<void>> {
  const directory = await createCompileCaches();
  process.env[COMPILE_CACHES_ENV] = directory;

  return async () => {
    delete process.env[COMPILE_CACHES_ENV];
    await rm(directory, { recursive: true, force: true });
  };
}
