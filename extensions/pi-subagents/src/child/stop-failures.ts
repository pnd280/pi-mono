import type { Readable } from "node:stream";
import { StringDecoder } from "node:string_decoder";

const STOP_FAILURE_PREFIX = "pi-subagents: owned-process cleanup failed: ";

const STOP_FAILURE_MAX = 4_096;

const FORWARD_MS = 1_000;

function forwardStderr(text: string): Promise<void> {
  const onError = (error: NodeJS.ErrnoException) => {
    if (error.code !== "EPIPE" && process.stderr.listenerCount("error") === 1) throw error;
  };

  process.stderr.on("error", onError);

  return new Promise((resolve) => {
    const timer = globalThis.setTimeout(resolve, FORWARD_MS);
    process.stderr.write(text, () => {
      clearTimeout(timer);
      setImmediate(() => process.stderr.off("error", onError));
      resolve();
    });
  });
}

export function forwardStopFailures(messages: readonly string[]): Promise<void> {
  return forwardStderr(messages.map((message) => `\n${STOP_FAILURE_PREFIX}${message}\n`).join(""));
}

export function observeStopFailures(stream: Readable, receive: (message: string) => void): void {
  const decoder = new StringDecoder("utf8");
  let line: string | undefined = "";

  const add = (text: string) => {
    if (line === undefined) return;
    line = (line + text).slice(0, STOP_FAILURE_PREFIX.length + STOP_FAILURE_MAX);
    if (!line.startsWith(STOP_FAILURE_PREFIX) && !STOP_FAILURE_PREFIX.startsWith(line))
      line = undefined;
  };

  const end = () => {
    if (line?.startsWith(STOP_FAILURE_PREFIX)) receive(line.slice(STOP_FAILURE_PREFIX.length));
    line = "";
  };

  stream.on("data", (chunk: Buffer) => {
    const [first = "", ...rest] = decoder.write(chunk).split("\n");
    add(first);

    for (const part of rest) {
      end();
      add(part);
    }
  });
  stream.once("close", () => {
    add(decoder.end());
    end();
  });
}
