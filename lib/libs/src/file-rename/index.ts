import { renameSync } from "node:fs";
import { rename } from "node:fs/promises";
import { setTimeout } from "node:timers/promises";

import { hasErrorCode } from "@pi-mono/utils/errors";

const ATTEMPTS = 10;
const sleeper = new Int32Array(new SharedArrayBuffer(4));

function retryable(error: unknown, attempt: number): boolean {
  return (
    process.platform === "win32" &&
    attempt < ATTEMPTS &&
    hasErrorCode(error, "EPERM", "EACCES", "EBUSY")
  );
}

export async function renameWithRetry(source: string, target: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await rename(source, target);
    } catch (error) {
      if (!retryable(error, attempt)) throw error;
      await setTimeout(attempt * 10);
    }
  }
}

export function renameWithRetrySync(source: string, target: string): void {
  for (let attempt = 1; ; attempt++) {
    try {
      return renameSync(source, target);
    } catch (error) {
      if (!retryable(error, attempt)) throw error;
      Atomics.wait(sleeper, 0, 0, attempt * 10);
    }
  }
}
