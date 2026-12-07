import { isUtf8 } from "node:buffer";
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";

export const MAX_SETTINGS_FILE_BYTES = 1024 * 1024;

export function readSettingsFile(path: string): string | undefined {
  const descriptor = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);

  try {
    const stats = fstatSync(descriptor);
    if (!stats.isFile() || stats.size > MAX_SETTINGS_FILE_BYTES) return undefined;
    const data = Buffer.allocUnsafe(stats.size + 1);
    let length = 0;

    while (length < data.length) {
      const count = readSync(descriptor, data, length, data.length - length, null);
      if (count === 0) break;
      length += count;
    }

    if (length !== stats.size) return undefined;
    const bytes = data.subarray(0, length);

    return isUtf8(bytes) ? bytes.toString("utf8") : undefined;
  } finally {
    closeSync(descriptor);
  }
}
