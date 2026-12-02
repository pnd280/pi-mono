import { spawn } from "node:child_process";
import { constants, type BigIntStats } from "node:fs";
import { lstat, mkdir, open, realpath, stat, type FileHandle } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname } from "node:path";

import { hasErrorCode } from "@pi-mono/utils/errors";

import { PrivateFileError, ReadLimitError } from "./errors.ts";

export async function checkHandle(handle: FileHandle, directory = false): Promise<void> {
  const uid = process.getuid?.();
  const stat = await handle.stat();

  if (uid !== undefined && stat.uid !== uid)
    throw new PrivateFileError("Storage ownership is not private to the current user.");
  if (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink > 1)
    throw new PrivateFileError(
      "Storage must use owned directories and regular, non-hard-linked files."
    );
  if (uid === undefined) return;
  await handle.chmod(directory ? 0o700 : 0o600);
  if (process.platform === "darwin") await removeMacAcl(handle);
  const checked = await handle.stat();

  if ((checked.mode & 0o7777) !== (directory ? 0o700 : 0o600))
    throw new PrivateFileError("Filesystem cannot establish private storage permissions.");
}

function removeMacAcl(handle: FileHandle): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("/bin/chmod", ["-N", "/dev/fd/3"], {
      stdio: ["ignore", "ignore", "ignore", handle.fd]
    });
    child.once("error", () =>
      reject(new PrivateFileError("Cannot establish private ACL restrictions."))
    );
    child.once("close", (code) => {
      if (code === 0) resolve();
      else reject(new PrivateFileError("Cannot establish private ACL restrictions."));
    });
  });
}

const outsideProfile = "On Windows, private storage must be inside the user profile.";

async function withinProfile(real: string, profile: BigIntStats): Promise<boolean> {
  for (let current = real; ; current = dirname(current)) {
    const entry = await lstat(current, { bigint: true });

    if (entry.dev !== profile.dev) return false;
    if (entry.ino === profile.ino) return true;
    if (dirname(current) === current) return false;
  }
}

async function checkProfileDirectory(
  handle: FileHandle,
  path: string,
  profile: BigIntStats
): Promise<void> {
  const real = await realpath(path);
  const [opened, resolved] = await Promise.all([
    handle.stat({ bigint: true }),
    lstat(real, { bigint: true })
  ]);

  if (
    opened.dev !== profile.dev ||
    opened.ino === profile.ino ||
    resolved.dev !== opened.dev ||
    resolved.ino !== opened.ino ||
    !(await withinProfile(dirname(real), profile))
  )
    throw new PrivateFileError(outsideProfile);
}

async function checkEntry(handle: FileHandle, entry: BigIntStats): Promise<void> {
  const opened = await handle.stat({ bigint: true });

  if (opened.dev !== entry.dev || opened.ino !== entry.ino)
    throw new PrivateFileError("Storage path is a link or changed while opening; access refused.");
}

export async function privateDirectory(path: string): Promise<void> {
  const profile =
    process.getuid === undefined ? await stat(homedir(), { bigint: true }) : undefined;
  if (profile && !(await withinProfile(await realpath(dirname(path)), profile)))
    throw new PrivateFileError(outsideProfile);

  try {
    await mkdir(path, { mode: 0o700 });
  } catch (error) {
    if (!hasErrorCode(error, "EEXIST")) throw error;
  }

  const entry = profile ? await lstat(path, { bigint: true }) : undefined;
  const handle = await open(
    path,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  );

  try {
    if (profile && entry) {
      await checkEntry(handle, entry);
      await checkProfileDirectory(handle, path, profile);
    }

    await checkHandle(handle, true);
  } finally {
    await handle.close();
  }
}

export async function privateOpen(path: string): Promise<FileHandle> {
  const entry = await lstat(path, { bigint: true });
  if (!entry.isFile() || entry.nlink > 1n)
    throw new PrivateFileError(
      "Storage file is a symlink, hard link, or nonregular file; access refused."
    );
  const handle = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    0o600
  );

  try {
    if (process.getuid === undefined) await checkEntry(handle, entry);
    await checkHandle(handle);

    return handle;
  } catch (error) {
    await handle.close();
    throw error;
  }
}

export async function boundedRead(path: string, maxBytes: number): Promise<Buffer | undefined> {
  let handle: FileHandle;

  try {
    handle = await privateOpen(path);
  } catch (error) {
    if (hasErrorCode(error, "ENOENT")) return undefined;
    throw error;
  }

  try {
    if ((await handle.stat()).size > maxBytes) throw new ReadLimitError();
    const chunks: Buffer[] = [];
    let total = 0;

    while (total <= maxBytes) {
      const chunk = Buffer.allocUnsafe(Math.min(64 * 1024, maxBytes + 1 - total));
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, total);

      if (bytesRead === 0) return Buffer.concat(chunks, total);
      total += bytesRead;
      chunks.push(chunk.subarray(0, bytesRead));
    }

    throw new ReadLimitError();
  } finally {
    await handle.close();
  }
}

export async function sameFile(path: string, handle: FileHandle): Promise<boolean> {
  const [actual, owned] = await Promise.all([
    lstat(path, { bigint: true }),
    handle.stat({ bigint: true })
  ]);

  return !actual.isSymbolicLink() && actual.dev === owned.dev && actual.ino === owned.ino;
}
