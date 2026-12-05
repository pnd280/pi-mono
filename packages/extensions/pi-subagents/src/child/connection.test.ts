import { spawn } from "node:child_process";

import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { expect, test } from "vite-plus/test";

import { SESSION_MAX_BYTES } from "../constants.ts";
import { ChildConnection } from "./connection.ts";
import type { RpcRecord } from "./rpc-records.ts";

const CONTROL = '{"type":"agent_start"}\n';

const STREAM = `
const mode = process.argv[1];
const write = (data) => new Promise((resolve) => process.stdout.write(data, resolve));
const next = () => new Promise((resolve) => process.stdin.once("data", resolve));
const start = '{"type":"agent_start","text":"';
const open = ${JSON.stringify(CONTROL)} + start;
const close = '"}\\n{"type":"agent_end"}\\n';
await next();
if (mode === "utf8") await write(Buffer.concat([Buffer.from(open), Buffer.from([0xff]), Buffer.from(close)]));
else {
  const fill = ${SESSION_MAX_BYTES} - start.length;
  await write(open + "a".repeat(fill % 2));
  const block = Buffer.from("\\u00e9".repeat(512 * 1024));
  for (let left = fill - (fill % 2); left > 0; left -= block.length)
    await write(block.subarray(0, Math.min(left, block.length)));
  await next();
  await write("\\u00e9" + close);
}
await next();
`;

test.each([
  { name: "invalid UTF-8 inside a JSON string", mode: "utf8" },
  { name: "a record whose bytes exceed the limit while its characters do not", mode: "oversized" }
])("$name fails the connection and stops dispatch", async ({ mode }) => {
  const child = spawn(process.execPath, ["--input-type=module", "-e", STREAM, mode], {
    timeout: STEP_TIMEOUT_MS,
    killSignal: "SIGKILL"
  });
  const connection = new ChildConnection(child);
  const records: RpcRecord[] = [];
  const errors: Error[] = [];
  connection.subscribe((record) => records.push(record));
  connection.onError((error) => errors.push(error));
  let received = 0;
  child.stdout.on("data", (chunk: Buffer) => {
    const prefix = Buffer.byteLength(CONTROL) + SESSION_MAX_BYTES;
    if (received < prefix && (received += chunk.length) === prefix) child.stdin.write("\n");
  });

  try {
    await expect(connection.request({ type: "get_state" })).rejects.toThrow(
      "Invalid Pi RPC record"
    );
    expect(errors).toHaveLength(1);
    expect(records).toEqual([{ type: "agent_start" }]);
  } finally {
    child.kill("SIGKILL");
    await connection.closed;
  }
});
