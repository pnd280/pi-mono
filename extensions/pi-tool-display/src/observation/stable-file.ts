import { constants } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";

import { hasErrorCode } from "@pi-mono/utils/errors";

type StableFileRead<T> =
  | { readonly status: "stable"; readonly value: T }
  | { readonly status: "missing" | "not-file" | "too-large" | "changed" };

export async function readStableFile<T>(
  path: string,
  read: (file: FileHandle, size: number) => Promise<T | undefined>,
  { maxBytes = Infinity }: { maxBytes?: number } = {}
): Promise<StableFileRead<T>> {
  let file: FileHandle | undefined;

  try {
    try {
      file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
    } catch (error) {
      if (hasErrorCode(error, "ENOENT")) return { status: "missing" };
      throw error;
    }

    const before = await file.stat();
    if (!before.isFile()) return { status: "not-file" };
    if (before.size > maxBytes) return { status: "too-large" };
    const value = await read(file, before.size);
    const after = await file.stat();

    return value === undefined || before.size !== after.size || before.mtimeMs !== after.mtimeMs
      ? { status: "changed" }
      : { status: "stable", value };
  } finally {
    await file?.close().catch(() => {});
  }
}
