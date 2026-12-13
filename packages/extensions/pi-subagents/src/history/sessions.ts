import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { resolve } from "node:path";

import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { hasErrorCode } from "@pi-mono/utils/errors";
import { z } from "zod";

import { MARKER_ENTRY, SESSION_MAX_BYTES } from "../constants.ts";
import type { TaskRecord } from "../tasks/records.ts";
import { isSessionEntry } from "./entry-schema.ts";

const headerSchema = z.object({
  type: z.literal("session"),
  id: z.string().min(1),
  cwd: z.string().min(1)
});

const markerSchema = z.object({ run_id: z.string().min(1) });

const UNAVAILABLE = "Subagent session history is unavailable";

type Parsed = NonNullable<ReturnType<typeof parseSession>> & { size: number; stamp: string };

const cache = new Map<string, Parsed>();

function remember(path: string, parsed: Parsed): void {
  cache.delete(path);
  cache.set(path, parsed);
  let total = 0;
  for (const value of cache.values()) total += value.size;

  for (const [key, value] of cache) {
    if (total <= SESSION_MAX_BYTES || key === path) break;
    cache.delete(key);
    total -= value.size;
  }
}

function isMarker(entry: SessionEntry, runId?: string): boolean {
  if (entry.type !== "custom" || entry.customType !== MARKER_ENTRY) return false;

  return runId === undefined || markerSchema.safeParse(entry.data).data?.run_id === runId;
}

function runLeaf(
  entries: readonly SessionEntry[],
  runId: string
): { leaf: string; parent: string | null } | undefined {
  const start = entries.findIndex((entry) => isMarker(entry, runId));
  const marker = entries[start];
  if (!marker) return undefined;
  const members = new Set([marker.id]);
  let leaf = marker.id;

  for (const entry of entries.slice(start + 1)) {
    if (isMarker(entry) || entry.parentId === null || !members.has(entry.parentId)) continue;
    members.add(entry.id);
    leaf = entry.id;
  }

  return { leaf, parent: marker.parentId };
}

function branchTo(entries: readonly SessionEntry[], leafId: string | null): SessionEntry[] {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const branch: SessionEntry[] = [];

  for (let id = leafId; id !== null;) {
    const entry = byId.get(id);
    if (!entry) throw new Error(UNAVAILABLE);
    branch.push(entry);
    id = entry.parentId;
  }

  return branch.reverse();
}

export function navigationLeaf(target: SessionEntry | undefined, targetId: string): string | null {
  return (target?.type === "message" && target.message.role === "user") ||
    target?.type === "custom_message"
    ? target.parentId
    : targetId;
}

function unanswered(entry: SessionEntry): boolean {
  return (
    (entry.type === "message" && entry.message.role === "user") ||
    entry.type === "custom_message" ||
    (entry.type === "custom" && !isMarker(entry)) ||
    entry.type === "model_change" ||
    entry.type === "thinking_level_change" ||
    entry.type === "session_info" ||
    entry.type === "label"
  );
}

export function resumePoint(
  entries: readonly SessionEntry[],
  runId: string
): { leafId: string; interrupted: boolean } | undefined {
  const run = runLeaf(entries, runId);
  if (!run) return undefined;
  const branch = branchTo(entries, run.leaf);
  const last = branch.filter((entry) => !unanswered(entry)).at(-1);
  if (!last) return undefined;
  const pending = new Set<string>();

  for (const item of branch) {
    if (item.type !== "message") continue;
    const { message } = item;

    if (message.role === "assistant") {
      if (message.stopReason === "error" || message.stopReason === "aborted") continue;
      pending.clear();
      for (const block of message.content) if (block.type === "toolCall") pending.add(block.id);
    } else if (message.role === "toolResult") pending.delete(message.toolCallId);
  }

  return { leafId: last.id, interrupted: pending.size > 0 };
}

const utf8 = new TextDecoder("utf-8", { fatal: true });

function parseLine(line: Buffer): unknown {
  try {
    return JSON.parse(utf8.decode(line));
  } catch {
    return undefined;
  }
}

function parseSession(buffer: Buffer) {
  const records: unknown[] = [];

  for (let start = 0, end = buffer.indexOf(0x0a); end >= 0; end = buffer.indexOf(0x0a, start)) {
    const record = parseLine(buffer.subarray(start, end));
    if (record !== undefined) records.push(record);
    start = end + 1;
  }

  if (records.length === 0) return undefined;
  const [first, ...entries] = records;
  const header = headerSchema.safeParse(first).data;
  if (!header) throw new Error(UNAVAILABLE);

  const ids = new Set<string>();
  const valid: SessionEntry[] = [];

  for (const entry of entries) {
    if (
      !isSessionEntry(entry) ||
      ids.has(entry.id) ||
      (entry.parentId !== null && !ids.has(entry.parentId))
    )
      throw new Error(UNAVAILABLE);
    ids.add(entry.id);
    valid.push(entry);
  }

  return { ...header, entries: valid };
}

async function readSession(file: string): Promise<Parsed | undefined> {
  let handle;

  try {
    handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK);
  } catch (error) {
    if (hasErrorCode(error, "ENOENT")) return undefined;
    throw error;
  }

  try {
    const stat = await handle.stat();
    const { size } = stat;
    if (!stat.isFile() || size > SESSION_MAX_BYTES) throw new Error(UNAVAILABLE);
    const stamp = [size, stat.mtimeMs, stat.ctimeMs, stat.dev, stat.ino].join();
    const cached = cache.get(file);
    if (cached?.stamp === stamp) return cached;
    const buffer = Buffer.alloc(size);
    let offset = 0;

    while (offset < size) {
      const { bytesRead } = await handle.read(buffer, offset, size - offset, offset);
      if (bytesRead === 0) throw new Error(UNAVAILABLE);
      offset += bytesRead;
    }

    const session = parseSession(buffer);
    if (!session) return undefined;
    const parsed = { size, stamp, ...session };
    remember(file, parsed);

    return parsed;
  } finally {
    await handle.close();
  }
}

export async function checkSession(
  task: Pick<TaskRecord, "task_id" | "session_file" | "session_id">,
  cwd: string
) {
  const session = await readSession(task.session_file);
  if (!session) throw new Error("Subagent session file is missing");
  if (session.id !== task.session_id)
    throw new Error("Subagent session identity does not match its task");
  const [owner, current] = await Promise.all([realpath(session.cwd), realpath(cwd)]).catch(() => [
    resolve(session.cwd),
    resolve(cwd)
  ]);
  if (owner !== current)
    throw new Error(
      `Task ${task.task_id} belongs to ${owner}, not ${current}; resume it from a supervisor in that directory`
    );
}

export type RunHistory = {
  readonly runId: string;
  readonly cwd: string;
  readonly entries: readonly SessionEntry[];
};

export async function readRunFile(
  task: TaskRecord,
  { descendants = false }: { descendants?: boolean } = {}
): Promise<RunHistory> {
  const runId = task.run_id;
  const session = await readSession(task.session_file);
  if (session && session.id !== task.session_id)
    throw new Error("Subagent session identity does not match its task");
  const run = session && runLeaf(session.entries, runId);

  if (!session || !run) {
    if (task.state === "active") return { runId, cwd: "", entries: [] };
    throw new Error(UNAVAILABLE);
  }

  const end = descendants && task.state === "active" ? run.parent : run.leaf;

  return { runId, cwd: session.cwd, entries: branchTo(session.entries, end) };
}
