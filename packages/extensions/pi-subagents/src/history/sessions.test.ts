import { execFile } from "node:child_process";
import { lstat, readFile, rename, rm, stat, truncate, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { SessionManager } from "@earendil-works/pi-coding-agent";
import { createValidationWorkspace, STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { expect, test } from "vite-plus/test";

import { MARKER_ENTRY } from "../constants.ts";
import { checkSession, resumePoint } from "./sessions.ts";

const header = { type: "session", version: 3, id: "recorded", cwd: "/fixture" };
const marker = {
  type: "custom",
  id: "marker",
  parentId: null,
  customType: MARKER_ENTRY,
  data: { run_id: "run" }
};
const valid = `${JSON.stringify(header)}\n${JSON.stringify(marker)}\n`;
const open = `${valid}{"type":"custom","id":"bad","parentId":"marker","data":"`;
const timestamp = "2026-01-01T00:00:00.000Z";
const record = (fields: object) =>
  `${JSON.stringify({ id: "bad", parentId: "marker", ...fields })}\n`;
const replaced = valid.replace('"recorded"', '"replaced"');

const malformed = {
  "a non-string message role": valid + record({ type: "message", message: { role: 1 } }),
  "a non-string compaction firstKeptEntryId":
    valid +
    record({ type: "compaction", timestamp, summary: "", firstKeptEntryId: 1, tokensBefore: 0 }),
  "a non-string context edit targetId":
    valid +
    record({ type: "message", id: "user", timestamp, message: { role: "user", content: "" } }) +
    record({ type: "context_edit", parentId: "user", timestamp, targetId: 1, replacement: null }),
  "duplicate entry IDs": `${valid}${JSON.stringify(marker)}\n`,
  "a broken parent link": valid + record({ ...marker, id: "orphan", parentId: "missing" })
};
const cases: { name: string; bytes?: string | Buffer; replace?: boolean }[] = [
  ...Object.entries(malformed).map(([name, bytes]) => ({ name, bytes })),
  { name: "a replaced inode with the cached size and modification time", replace: true },
  {
    name: "changed bytes on the cached inode with the cached size and modification time",
    replace: false
  }
];

async function advanceChangeTime(file: string, timestamp: number, cached: number) {
  for (let attempt = 0; attempt < 10_000; attempt++) {
    if ((await stat(file)).ctimeMs !== cached) return;
    await utimes(file, timestamp, timestamp);
  }
}

test.for(cases)(
  "rejects $name without changing the child file",
  async ({ bytes: data = replaced, replace }, context) => {
    const bytes = Buffer.from(data);
    const directory = await createValidationWorkspace("pi-subagents-history-");
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const file = join(directory, "work", "child.jsonl");
    const task = { task_id: "task", session_file: file, session_id: "recorded" };
    const timestamp = 1_700_000_000;
    await writeFile(file, valid);
    await utimes(file, timestamp, timestamp);
    await expect(checkSession(task, header.cwd)).resolves.toBeUndefined();
    expect(await readFile(file)).toEqual(Buffer.from(valid));
    const before = await stat(file);

    if (replace) {
      const replacement = join(directory, "work", "replacement.jsonl");
      await writeFile(replacement, bytes);
      await rename(replacement, file);
    } else await writeFile(file, bytes);
    await utimes(file, timestamp, timestamp);

    if (replace === false) await advanceChangeTime(file, timestamp, before.ctimeMs);

    if (replace !== undefined) {
      const after = await stat(file);
      expect(after.size).toBe(before.size);
      expect(after.mtimeMs).toBe(before.mtimeMs);
      expect(after.ino === before.ino).toBe(!replace);
      expect(replace || after.ctimeMs !== before.ctimeMs).toBe(true);
    }

    await expect(checkSession(task, header.cwd)).rejects.toThrow(
      replace === undefined
        ? "Subagent session history is unavailable"
        : "Subagent session identity does not match its task"
    );
    expect(await readFile(file)).toEqual(bytes);
  }
);

test.for([
  { name: "inside JSON", tail: Buffer.from(open) },
  {
    name: "inside a UTF-8 character",
    tail: Buffer.concat([Buffer.from(open), Buffer.from([0xc3])])
  }
])(
  "keeps a task whose unfinished final record ends $name resumable after Pi repairs it",
  async ({ tail }, context) => {
    const directory = await createValidationWorkspace("pi-subagents-history-");
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const file = join(directory, "work", "child.jsonl");
    const task = { task_id: "task", session_file: file, session_id: "recorded" };
    await writeFile(file, tail);
    await expect(checkSession(task, header.cwd)).resolves.toBeUndefined();
    expect(await readFile(file)).toEqual(tail);

    const session = SessionManager.open(file, join(directory, "sessions"));
    session.appendCustomEntry(MARKER_ENTRY, { run_id: "resumed" });
    expect(resumePoint(session.getEntries(), "resumed")).toBeDefined();

    expect((await readFile(file)).subarray(0, tail.length + 1)).toEqual(
      Buffer.concat([tail, Buffer.from("\n")])
    );
    await expect(checkSession(task, header.cwd)).resolves.toBeUndefined();
  }
);

const exec = promisify(execFile);

test("rejects an oversized child file without changing it", async (context) => {
  const directory = await createValidationWorkspace("pi-subagents-history-");
  context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "work", "child.jsonl");
  await writeFile(file, `${JSON.stringify(header)}\n`);
  await truncate(file, 64 * 1024 * 1024 + 1);
  const before = await lstat(file);

  await expect(
    checkSession({ task_id: "task", session_file: file, session_id: "recorded" }, header.cwd)
  ).rejects.toThrow("Subagent session history is unavailable");
  const after = await lstat(file);
  expect([after.ino, after.size, after.mtimeMs]).toEqual([before.ino, before.size, before.mtimeMs]);
});

test.skipIf(process.platform === "win32")(
  "rejects a FIFO child file without blocking",
  async (context) => {
    const directory = await createValidationWorkspace("pi-subagents-history-");
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const file = join(directory, "work", "child.jsonl");
    await exec("mkfifo", [file], { timeout: STEP_TIMEOUT_MS });

    await exec(
      process.execPath,
      [
        "--experimental-transform-types",
        "--input-type=module",
        "-e",
        `import assert from "node:assert/strict";
     import { checkSession } from ${JSON.stringify(new URL("./sessions.ts", import.meta.url).href)};
     await assert.rejects(
       checkSession({ task_id: "task", session_file: ${JSON.stringify(file)}, session_id: "recorded" }, "/fixture"),
       { message: "Subagent session history is unavailable" }
     );`
      ],
      { timeout: STEP_TIMEOUT_MS, killSignal: "SIGKILL" }
    );
    expect((await lstat(file)).isFIFO()).toBe(true);
  }
);
