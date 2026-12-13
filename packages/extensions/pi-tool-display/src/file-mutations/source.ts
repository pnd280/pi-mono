import { readStableFile } from "../observation/stable-file.ts";

export type FileObservation =
  | { readonly status: "ready"; readonly text: string }
  | {
      readonly status:
        | "missing"
        | "not-file"
        | "too-large"
        | "changed"
        | "invalid-utf8"
        | "unavailable";
    };

export function decodeTextFile(bytes: Uint8Array, maxBytes: number): FileObservation {
  if (bytes.length > maxBytes) return { status: "too-large" };

  try {
    return {
      status: "ready",
      text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)
    };
  } catch {
    return { status: "invalid-utf8" };
  }
}

export async function observeTextFile(path: string, maxBytes: number): Promise<FileObservation> {
  try {
    const read = await readStableFile(
      path,
      async (file, size) => {
        const buffer = Buffer.alloc(size + 1);
        let bytesRead = 0;

        while (bytesRead < buffer.length) {
          const count = (await file.read(buffer, bytesRead, buffer.length - bytesRead, bytesRead))
            .bytesRead;
          if (count === 0) break;
          bytesRead += count;
        }

        return bytesRead === size ? buffer.subarray(0, bytesRead) : undefined;
      },
      { maxBytes }
    );

    return read.status === "stable" ? decodeTextFile(read.value, maxBytes) : read;
  } catch {
    return { status: "unavailable" };
  }
}
