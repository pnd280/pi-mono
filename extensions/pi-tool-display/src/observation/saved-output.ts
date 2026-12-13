import {
  joinOutputText,
  outputOmission,
  sliceOutputText,
  type OutputText
} from "@pi-mono/utils/output-text";
import { decodeUtf8Window } from "@pi-mono/utils/utf8";

import type { SavedOutput } from "../contracts.ts";
import { readStableFile } from "./stable-file.ts";

const SAVED_OUTPUT_BYTES = 256 * 1024;

const SAVED_OUTPUT_LINES = 4000;

export async function readSavedOutput(path: string): Promise<SavedOutput> {
  try {
    const read = await readStableFile(path, async (file, fileSize) => {
      const size = Math.min(fileSize, SAVED_OUTPUT_BYTES);
      const buffer = Buffer.alloc(size);
      const oversized = fileSize > size;
      const head = oversized ? Math.ceil(size / 2) : size;
      const first = await file.read(buffer, 0, head, 0);
      const last = oversized
        ? await file.read(buffer, head, size - head, fileSize - (size - head))
        : undefined;

      return first.bytesRead !== head || (last && last.bytesRead !== size - head)
        ? undefined
        : { fileSize, size, buffer, oversized, head };
    });
    if (read.status === "not-file")
      return {
        path,
        notice: "Saved output unavailable: not a regular file; showing retained output."
      };
    if (read.status === "changed")
      return { path, notice: "Saved output incomplete or changing; showing retained output." };
    if (read.status !== "stable")
      return { path, notice: "Saved output unavailable; showing retained output." };
    const { fileSize, size, buffer, oversized, head } = read.value;
    const prefix = decodeUtf8Window(buffer.subarray(0, head), oversized ? "head" : undefined);
    const suffix = decodeUtf8Window(buffer.subarray(head), "tail");
    const omittedBytes = fileSize - size + prefix.omittedBytes + suffix.omittedBytes;
    let output: OutputText = oversized
      ? joinOutputText(
          [prefix.text, outputOmission(`… ${omittedBytes} bytes omitted …`), suffix.text],
          "\n"
        )
      : { text: prefix.text };
    const lines = output.text.split("\n");
    const lineLimited = lines.length > SAVED_OUTPUT_LINES;

    if (lineLimited) {
      const headLength = lines.slice(0, Math.ceil(SAVED_OUTPUT_LINES / 2)).join("\n").length;
      const tailLength = lines.slice(-Math.floor(SAVED_OUTPUT_LINES / 2)).join("\n").length;
      output = joinOutputText(
        [
          sliceOutputText(output, 0, headLength),
          outputOmission(`… ${lines.length - SAVED_OUTPUT_LINES} retained lines omitted …`),
          sliceOutputText(output, output.text.length - tailLength)
        ],
        "\n"
      );
    }

    return {
      path,
      ...output,
      notice:
        oversized || lineLimited
          ? "Saved output is a bounded head/tail preview, not complete output."
          : undefined
    };
  } catch {
    return { path, notice: "Saved output unavailable; showing retained output." };
  }
}
