import { constants } from "node:fs";
import { lstat, open, type FileHandle } from "node:fs/promises";
import { Writable } from "node:stream";

import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  truncateTail
} from "@earendil-works/pi-coding-agent";
import { decodeUtf8Window } from "@pi-mono/utils/utf8";
import { z } from "zod";

import { asError } from "../child/platform.ts";

const OMITTED = "Earlier output omitted";

const EARLIER_OUTPUT = `[${OMITTED}]`;

const LOG_TYPE = "pi-subagents.job-log";
const MAX_HEADER_BYTES = 256;

const headerSchema = z.object({
  type: z.literal(LOG_TYPE),
  omitted_bytes: z.int().nonnegative()
});

export class LogRewriteError extends Error {}

const encodeHeader = (omitted: number) =>
  Buffer.from(`${JSON.stringify({ type: LOG_TYPE, omitted_bytes: omitted })}\n`);

function decodeHeader(head: Buffer): { bytes: number; omitted: number } {
  if (head[0] === 0) throw new LogRewriteError("Job log is being compacted");
  const end = head.indexOf(0x0a);
  let value: unknown;

  try {
    value = end < 0 ? undefined : JSON.parse(head.subarray(0, end).toString("utf8"));
  } catch {
    value = undefined;
  }

  const header = headerSchema.safeParse(value).data;
  if (!header) throw new Error("Job log header is invalid");

  return { bytes: end + 1, omitted: header.omitted_bytes };
}

export function formatLogTail(
  window: Buffer,
  clipped: boolean,
  { maxBytes = DEFAULT_MAX_BYTES } = {}
): string {
  const text = clipped ? decodeUtf8Window(window, "tail").text : window.toString("utf8");
  const result = truncateTail(text, { maxBytes, maxLines: DEFAULT_MAX_LINES });

  return clipped || result.truncated ? `${EARLIER_OUTPUT}\n${result.content}` : result.content;
}

async function readHead(handle: FileHandle): Promise<Buffer> {
  const head = Buffer.alloc(MAX_HEADER_BYTES);
  const { bytesRead } = await handle.read(head, 0, head.length, 0);

  return head.subarray(0, bytesRead);
}

export async function readLogTail(
  path: string,
  { maxBytes = DEFAULT_MAX_BYTES } = {}
): Promise<string> {
  const entry = await lstat(path, { bigint: true });
  if (!entry.isFile()) throw new Error("Job log is not a regular file");
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);

  try {
    const stat = await handle.stat({ bigint: true });
    if (!stat.isFile() || stat.dev !== entry.dev || stat.ino !== entry.ino)
      throw new Error("Job log changed while it was opened");
    const head = await readHead(handle);
    const header = decodeHeader(head);
    const size = (await handle.stat()).size;
    const output = size - header.bytes;
    const length = Math.min(output, maxBytes);
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, size - length);
    const window = buffer.subarray(0, bytesRead);
    if (!(await readHead(handle)).subarray(0, header.bytes).equals(head.subarray(0, header.bytes)))
      throw new LogRewriteError("Job log was compacted while it was read");
    const text = formatLogTail(window, output > length, { maxBytes });

    return header.omitted ? `[${OMITTED}: ${header.omitted} bytes]\n${text}` : text;
  } finally {
    await handle.close();
  }
}

const MAX_LOG_BYTES = 16 * 1024 * 1024;
const RETAIN_LOG_BYTES = MAX_LOG_BYTES / 2;

export class JobLog extends Writable {
  private handle: FileHandle | undefined;
  private size = 0;
  private headerBytes = 0;
  private omitted = 0;

  constructor(private path: string) {
    super();
  }

  override _construct(callback: (error?: Error | null) => void): void {
    void this.create().then(
      () => {
        this.emit("open");
        callback();
      },
      (error: unknown) => callback(asError(error))
    );
  }

  private async create(): Promise<void> {
    const handle = await open(this.path, "wx+", 0o600);
    this.handle = handle;
    const header = encodeHeader(0);
    await this.writeAll(handle, header, 0);
    this.headerBytes = header.length;
    this.size = header.length;
  }

  override _write(
    chunk: Buffer,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void
  ): void {
    void this.append(chunk).then(
      () => callback(),
      (error: unknown) => callback(asError(error))
    );
  }

  override _writev(chunks: { chunk: Buffer }[], callback: (error?: Error | null) => void): void {
    void this.append(Buffer.concat(chunks.map(({ chunk }) => chunk))).then(
      () => callback(),
      (error: unknown) => callback(asError(error))
    );
  }

  override _destroy(error: Error | null, callback: (error?: Error | null) => void): void {
    if (!this.handle) {
      callback(error);

      return;
    }

    void this.handle.close().then(
      () => callback(error),
      (closeError: unknown) => callback(error ?? asError(closeError))
    );
  }

  private async append(data: Buffer): Promise<void> {
    const handle = this.handle;
    if (!handle) throw new Error("Job log is not open");

    if (this.size + data.length <= MAX_LOG_BYTES) {
      await this.writeAll(handle, data, this.size);
      this.size += data.length;

      return;
    }

    const previousBytes = Math.max(0, RETAIN_LOG_BYTES - data.length);
    const previous = Buffer.alloc(previousBytes);

    if (
      previousBytes &&
      (await handle.read(previous, 0, previousBytes, this.size - previousBytes)).bytesRead <
        previousBytes
    )
      throw new Error("Job log compaction read fewer bytes than it retains");

    const tail = Buffer.concat([previous, data.subarray(-RETAIN_LOG_BYTES)]);
    this.omitted += this.size - this.headerBytes + data.length - tail.length;
    const header = encodeHeader(this.omitted);
    await this.writeAll(handle, Buffer.from([0]), 0);
    await handle.truncate(header.length + tail.length);
    await this.writeAll(handle, tail, header.length);
    await this.writeAll(handle, header.subarray(1), 1);
    await this.writeAll(handle, header.subarray(0, 1), 0);
    this.headerBytes = header.length;
    this.size = header.length + tail.length;
  }

  private async writeAll(handle: FileHandle, data: Buffer, position: number): Promise<void> {
    let offset = 0;

    while (offset < data.length) {
      const { bytesWritten } = await handle.write(
        data,
        offset,
        data.length - offset,
        position + offset
      );
      offset += bytesWritten;
    }
  }
}
