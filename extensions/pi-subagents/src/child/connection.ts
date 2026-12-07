import type { ChildProcessWithoutNullStreams } from "node:child_process";

import type {
  RpcCommand,
  RpcExtensionUIResponse,
  RpcResponse
} from "@earendil-works/pi-coding-agent";
import { OutputBuffer } from "@pi-mono/libs/output-buffer";
import { outputOmission } from "@pi-mono/utils/output-text";

import { SESSION_MAX_BYTES } from "../constants.ts";
import { asError } from "./platform.ts";
import { isRpcRecord, type RpcRecord } from "./rpc-records.ts";

export type ProcessExit = {
  code: number | null;
  signal: NodeJS.Signals | null;
  error?: Error;
};

type PendingCommand = {
  resolve: (response: RpcResponse) => void;
  reject: (error: Error) => void;
};

const STDERR_MAX_BYTES = 16 * 1024;

const STDERR_EDGE_LINES = 20;

const STDERR_LINE_BYTES = 512;

const EXIT_RESPONSE_MS = 1_000;

const INVALID_RECORD = "Invalid Pi RPC record";

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function decodeRecord(bytes: Buffer): RpcRecord {
  let value: unknown;

  try {
    value = JSON.parse(utf8.decode(bytes).replace(/\r$/, ""));
  } catch {
    throw new Error(INVALID_RECORD);
  }

  if (!isRpcRecord(value)) throw new Error(INVALID_RECORD);

  return value;
}

export class ChildConnection {
  readonly closed: Promise<ProcessExit>;
  private pending = new Map<string, PendingCommand>();
  private listeners = new Set<(record: RpcRecord) => void>();
  private drainListeners = new Set<() => void>();
  private errorListeners = new Set<(error: Error) => void>();
  private nextId = 0;
  private inputClosed = false;
  private failure: Error | undefined;
  private exit: ProcessExit | undefined;
  private exitTimer: NodeJS.Timeout | undefined;
  private writes: Promise<void> = Promise.resolve();
  private buffered: Buffer[] = [];
  private bufferedBytes = 0;
  private stderr = new OutputBuffer({
    maxBytes: STDERR_MAX_BYTES,
    edgeLines: STDERR_EDGE_LINES,
    lineBytes: STDERR_LINE_BYTES,
    formatOmission: ({ count, unit }) => outputOmission(`[${count} stderr ${unit} omitted]`)
  });

  constructor(readonly process: ChildProcessWithoutNullStreams) {
    process.stdout.on("data", (chunk: Buffer) => this.ingest(chunk));
    process.stderr.on("data", (chunk: Buffer) => this.stderr.append(chunk));
    process.stderr.on("end", () => this.stderr.finish());
    process.stdin.on("error", (error: Error) => this.fail(error));
    process.stdout.on("error", (error: Error) => this.fail(error));
    process.stderr.on("error", (error: Error) => this.fail(error));
    process.once("error", (error) => this.fail(error));
    process.once("exit", (code, signal) => {
      this.exit = { code, signal };
      this.exitTimer = setTimeout(
        () => this.rejectPending(new Error(`Pi exited (code ${code}, signal ${signal})`)),
        EXIT_RESPONSE_MS
      ).unref();
    });
    this.closed = new Promise((resolve) => {
      process.once("close", (code, signal) => {
        clearTimeout(this.exitTimer);
        this.clearFraming();
        this.stderr.finish();
        this.exit = { code, signal, ...(this.failure ? { error: this.failure } : {}) };
        this.rejectPending(new Error(`Pi closed (code ${code}, signal ${signal})`));
        resolve(this.exit);
      });
    });
  }

  get pendingCount(): number {
    return this.pending.size;
  }

  get stderrTail(): string {
    return this.stderr.snapshot().text;
  }

  subscribe(listener: (record: RpcRecord) => void): () => void {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  }

  onDrain(listener: () => void): () => void {
    this.drainListeners.add(listener);

    return () => this.drainListeners.delete(listener);
  }

  onError(listener: (error: Error) => void): () => void {
    this.errorListeners.add(listener);

    return () => this.errorListeners.delete(listener);
  }

  request(command: RpcCommand): Promise<RpcResponse> {
    if (this.inputClosed || this.exit || this.failure) {
      return Promise.reject(this.failure ?? new Error("Pi connection is closed"));
    }

    const id = String(++this.nextId);
    const response = new Promise<RpcResponse>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
    });
    void this.write({ ...command, id }).catch((error: unknown) => {
      this.fail(asError(error));
    });

    return response;
  }

  respond(response: RpcExtensionUIResponse): Promise<void> {
    return this.write(response);
  }

  closeInput(): void {
    if (this.inputClosed) return;
    this.inputClosed = true;
    void this.writes.then(() => this.process.stdin.end());
  }

  private write(record: RpcCommand | RpcExtensionUIResponse): Promise<void> {
    if (this.inputClosed || this.exit || this.failure) {
      return Promise.reject(this.failure ?? new Error("Pi connection is closed"));
    }

    const line = `${JSON.stringify(record)}\n`;
    const written = this.writes.then(
      () =>
        new Promise<void>((resolve, reject) => {
          this.process.stdin.write(line, (error) => (error ? reject(error) : resolve()));
        })
    );
    this.writes = written.catch(() => {});

    return written;
  }

  private ingest(chunk: Buffer): void {
    let start = 0;

    while (!this.failure) {
      const newline = chunk.indexOf(0x0a, start);
      const appended = this.append(chunk.subarray(start, newline === -1 ? chunk.length : newline));
      if (!appended || newline === -1) return;
      start = newline + 1;
      this.endLine();
    }
  }

  private append(bytes: Buffer): boolean {
    if (this.bufferedBytes + bytes.length <= SESSION_MAX_BYTES) {
      this.buffered.push(bytes);
      this.bufferedBytes += bytes.length;

      return true;
    }

    this.fail(new Error(INVALID_RECORD));

    return false;
  }

  private endLine(): void {
    const line = Buffer.concat(this.buffered, this.bufferedBytes);
    this.buffered = [];
    this.bufferedBytes = 0;

    try {
      this.dispatch(decodeRecord(line));
    } catch (error) {
      this.fail(asError(error));
    }
  }

  private dispatch(record: RpcRecord): void {
    if (record.type === "response" && record.id !== undefined) {
      const pending = this.pending.get(record.id);
      this.pending.delete(record.id);
      pending?.resolve(record);
    }

    for (const listener of this.listeners) listener(record);

    if (this.pending.size === 0) {
      for (const listener of this.drainListeners) listener();
    }
  }

  private clearFraming(): void {
    this.buffered = [];
    this.bufferedBytes = 0;
  }

  private rejectPending(error: Error): void {
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }

  private fail(error: Error): void {
    if (this.failure) return;
    this.failure = error;
    this.clearFraming();
    this.rejectPending(error);
    for (const listener of this.errorListeners) listener(error);
  }
}
