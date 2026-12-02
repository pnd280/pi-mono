import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { open, unlink } from "node:fs/promises";

import { renameWithRetry } from "@pi-mono/libs/file-rename";

import { checkHandle, sameFile } from "./privacy.ts";

export type WriteHooks = {
  beforeWrite?(): Promise<void>;
  beforeRename?(): Promise<void>;
};

export type AtomicWriteWarning = "close";

export async function atomicReplace(
  path: string,
  content: string,
  hooks: WriteHooks = {}
): Promise<AtomicWriteWarning[]> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  const handle = await open(
    temporary,
    constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW,
    0o600
  );
  let committed = false;
  const warnings: AtomicWriteWarning[] = [];

  try {
    await checkHandle(handle);
    await hooks.beforeWrite?.();
    await handle.writeFile(content, "utf8");
    await handle.sync();
    await hooks.beforeRename?.();
    await renameWithRetry(temporary, path);
    committed = true;
  } catch (error) {
    try {
      if (await sameFile(temporary, handle)) await unlink(temporary);
    } catch {}

    throw error;
  } finally {
    try {
      await handle.close();
    } catch {
      if (committed) warnings.push("close");
    }
  }

  return warnings;
}
