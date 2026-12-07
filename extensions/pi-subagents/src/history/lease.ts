import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rmdir,
  unlink,
  writeFile
} from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { renameWithRetry } from "@pi-mono/libs/file-rename";
import { hasErrorCode } from "@pi-mono/utils/errors";

async function ignoreMissing(operation: Promise<unknown>): Promise<void> {
  try {
    await operation;
  } catch (error) {
    if (!hasErrorCode(error, "ENOENT")) throw error;
  }
}

async function canonical(file: string): Promise<string> {
  try {
    return await realpath(file);
  } catch (error) {
    if (!hasErrorCode(error, "ENOENT")) throw error;

    return join(await realpath(dirname(file)), basename(file));
  }
}

async function alive(pid: number): Promise<boolean> {
  try {
    process.kill(pid, 0);
  } catch (error) {
    return !hasErrorCode(error, "ESRCH");
  }

  if (process.platform !== "linux") return true;
  let stat: string;

  try {
    stat = await readFile(`/proc/${pid}/stat`, "utf8");
  } catch (error) {
    return !hasErrorCode(error, "ENOENT", "ESRCH");
  }

  return stat.slice(stat.lastIndexOf(")") + 2)[0] !== "Z";
}

const releasedKey = Symbol.for("pi-subagents.released-lease-entries");

function releasedEntries(): Set<unknown> {
  const retained: unknown = Reflect.get(process, releasedKey);
  if (retained instanceof Set) return retained;
  const entries = new Set<unknown>();
  Reflect.set(process, releasedKey, entries);

  return entries;
}

function pids(text: string): number[] | undefined {
  const values = text.split(" ").map(Number);

  return values.every((pid) => Number.isSafeInteger(pid) && pid > 0) ? values : undefined;
}

async function readEntry(path: string) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);

  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 1024) return undefined;
    const buffer = Buffer.alloc(1025);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);

    return {
      processes: pids(buffer.subarray(0, bytesRead).toString("utf8")),
      dev: stat.dev,
      ino: stat.ino
    };
  } finally {
    await handle.close();
  }
}

async function removeReleased(path: string): Promise<void> {
  try {
    await ignoreMissing(unlink(path));
    releasedEntries().delete(path);
  } catch {}
}

export class WriterLease {
  private released = false;
  private queue: Promise<void> = Promise.resolve();

  private constructor(
    private readonly directory: string,
    private readonly entry: string,
    private processes: number[]
  ) {}

  static async acquire(file: string, processes: number[]): Promise<WriterLease> {
    const directory = `${await canonical(file)}.lease`;
    const lease = new WriterLease(directory, join(directory, randomUUID()), processes);

    try {
      await lease.write();

      for (const name of await readdir(directory)) {
        const path = join(directory, name);
        if (name.startsWith(".") || path === lease.entry) continue;

        if (releasedEntries().has(path)) {
          await removeReleased(path);
          continue;
        }

        try {
          const holder = await readEntry(path);
          if (!holder?.processes || (await Promise.all(holder.processes.map(alive))).includes(true))
            throw new Error("Task is running in another process");
          const current = await lstat(path);
          if (current.dev !== holder.dev || current.ino !== holder.ino)
            throw new Error("Task is running in another process");
          await ignoreMissing(unlink(path));
        } catch (error) {
          if (hasErrorCode(error, "ENOENT")) continue;
          throw error;
        }
      }
    } catch (error) {
      await lease.release().catch(() => {});
      throw error;
    }

    return lease;
  }

  add(pid: number): Promise<void> {
    return this.enqueue(async () => {
      if (this.released) return;
      this.processes = [...this.processes, pid];
      await this.write();
    });
  }

  release(): Promise<void> {
    return this.enqueue(async () => {
      if (this.released) return;
      this.released = true;

      try {
        await ignoreMissing(unlink(this.entry));
      } catch (error) {
        releasedEntries().add(this.entry);
        throw error;
      }

      try {
        await rmdir(this.directory);
      } catch {}
    });
  }

  private enqueue(operation: () => Promise<void>): Promise<void> {
    const result = this.queue.then(operation);
    this.queue = result.catch(() => {});

    return result;
  }

  private async write(): Promise<void> {
    const temporary = join(this.directory, `.${randomUUID()}`);

    for (let attempt = 0; ; attempt++) {
      try {
        await mkdir(this.directory, { recursive: true, mode: 0o700 });
        await writeFile(temporary, this.processes.join(" "), { flag: "wx", mode: 0o600 });
        await renameWithRetry(temporary, this.entry);

        return;
      } catch (error) {
        await ignoreMissing(unlink(temporary));
        if (!hasErrorCode(error, "ENOENT") || attempt >= 3) throw error;
      }
    }
  }
}
