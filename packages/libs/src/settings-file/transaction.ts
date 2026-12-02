import { randomUUID } from "node:crypto";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync
} from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";

import { hasErrorCode } from "@pi-mono/utils/errors";
import type * as ProperLockfile from "proper-lockfile";
import { z } from "zod";

import { renameWithRetrySync } from "../file-rename/index.ts";
import { MAX_SETTINGS_FILE_BYTES, readSettingsFile } from "./read.ts";

const recordSchema = z.record(z.string(), z.unknown());

let lockfile: typeof ProperLockfile | undefined;

function loadLockfile(): typeof ProperLockfile {
  const load: (id: string) => typeof ProperLockfile = createRequire(import.meta.url);

  return (lockfile ??= load("proper-lockfile"));
}

export function isSettingsRecord(value: unknown): value is Record<string, unknown> {
  return recordSchema.safeParse(value).success;
}

function missing(error: unknown): boolean {
  return hasErrorCode(error, "ENOENT");
}

export function readSettingsRecord(path: string): Record<string, unknown> {
  try {
    const source = readSettingsFile(path);
    if (source === undefined)
      throw new Error("Settings must be a complete regular file up to 1 MiB.");
    if (source === "") return {};

    const record: unknown = JSON.parse(source.startsWith("\uFEFF") ? source.slice(1) : source);
    if (!isSettingsRecord(record)) throw new Error("Settings must be a JSON object.");

    return record;
  } catch (error) {
    if (missing(error)) return {};
    throw new Error(
      "Cannot read settings. Check access, JSON syntax, and the 1 MiB regular-file limit."
    );
  }
}

function linkTarget(path: string): string | undefined {
  try {
    if (!lstatSync(path).isSymbolicLink()) return undefined;
  } catch (error) {
    if (missing(error)) return undefined;
    throw error;
  }

  return realpathSync(path);
}

function lockDestination(path: string, target: string | undefined): () => void {
  const { lockSync } = loadLockfile();
  const supplied = join(realpathSync(dirname(path)), basename(path));
  if (target === undefined || target === supplied) return lockSync(path, { realpath: false });
  const [first, second] = supplied < target ? [path, target] : [target, path];
  const releaseFirst = lockSync(first, { realpath: false });
  let releaseSecond: () => void;

  try {
    releaseSecond = lockSync(second, { realpath: false });
  } catch (error) {
    releaseFirst();
    throw error;
  }

  return () => {
    try {
      releaseSecond();
    } finally {
      releaseFirst();
    }
  };
}

type SettingsFieldReplacement = {
  key: string;
  field: string;
  value: unknown;
};

export function replaceSettingsField(
  path: string,
  { key, field, value }: SettingsFieldReplacement
): void {
  let temporary: string | undefined;
  let release: (() => void) | undefined;

  try {
    mkdirSync(dirname(path), { recursive: true });
    const link = linkTarget(path);
    release = lockDestination(path, link);
    if (linkTarget(path) !== link) throw new Error("Settings link changed during the update.");
    const target = link ?? path;
    const record = readSettingsRecord(target);
    const section = record[key] === undefined ? {} : record[key];
    if (!isSettingsRecord(section)) throw new Error("Settings section must be an object.");
    record[key] = { ...section, [field]: value };
    const content = `${JSON.stringify(record, null, 2)}\n`;
    if (Buffer.byteLength(content) > MAX_SETTINGS_FILE_BYTES)
      throw new Error("Settings exceed 1 MiB.");
    let mode = 0o600;

    try {
      mode = statSync(target).mode & 0o777;
    } catch (error) {
      if (!missing(error)) throw error;
    }

    temporary = `${target}.${randomUUID()}.tmp`;
    writeFileSync(temporary, content, { flag: "wx", mode });
    chmodSync(temporary, mode);
    renameWithRetrySync(temporary, target);
  } finally {
    try {
      if (temporary) rmSync(temporary, { force: true });
    } finally {
      release?.();
    }
  }
}
