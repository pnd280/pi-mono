import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { contentText } from "@earendil-works/pi-ai";
import type { FileEntry } from "@earendil-works/pi-coding-agent";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { expect, type ExpectStatic } from "vite-plus/test";
import { z } from "zod";

import type { RpcRecord } from "../src/child/rpc-records.ts";
import { KILL_GRACE_MS, RESULT_MESSAGE, RUN_USAGE_KIND, STOP_GRACE_MS } from "../src/constants.ts";
import { detailsSchema, type ToolDetails } from "../src/details.ts";
import { taskRecordSchema } from "../src/tasks/records.ts";
import { killFixtureProcesses, remainingProcesses } from "./processes.ts";
import { Supervisor } from "./supervisor.ts";
import { createFixtureWorkspace } from "./workspace.ts";

export const LONG_GRACE_LIMIT = 3 + Math.ceil(STEP_TIMEOUT_MS / (STOP_GRACE_MS + KILL_GRACE_MS));

export async function release(
  directory: string,
  name: "exit-release" | "job-release" | "run-release"
) {
  await writeFile(join(directory, "work", name), "");
}

export async function bounded<T>(promise: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Timed out waiting for ${label}`)),
          STEP_TIMEOUT_MS
        );
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function fixture(
  body: (host: Supervisor, directory: string) => Promise<void>,
  {
    maxConcurrent = 4,
    maxDepth = 2,
    settings = {}
  }: { maxConcurrent?: number; maxDepth?: number; settings?: Record<string, unknown> } = {}
) {
  await withFixture(async (directory, start) => body(await start(), directory), {
    settings: { "ext.pi-subagents": { maxConcurrent, maxDepth }, ...settings }
  });
}

export async function withFixture(
  body: (
    directory: string,
    start: (options?: Parameters<typeof Supervisor.start>[1]) => Promise<Supervisor>
  ) => Promise<void>,
  options: Parameters<typeof createFixtureWorkspace>[0] = {}
): Promise<void> {
  const directory = await createFixtureWorkspace(options);
  const hosts: Supervisor[] = [];

  try {
    await body(directory, async (launchOptions) => {
      const host = await Supervisor.start(directory, launchOptions);
      hosts.push(host);

      return host;
    });
  } finally {
    await cleanUp(directory, hosts);
  }
}

async function cleanUp(directory: string, hosts: readonly Supervisor[]): Promise<void> {
  const stops = await Promise.allSettled(hosts.map((host) => host.stop()));
  const leaked = await remainingProcesses(directory);
  await killFixtureProcesses(directory);
  await rm(directory, { recursive: true, force: true });
  for (const stop of stops) if (stop.status === "rejected") throw stop.reason;
  expect(leaked, "Processes leaked after the supervisor exited").toEqual([]);
}

function tokens(usage: ToolDetails["usage"]): number {
  return usage.input + usage.output + usage.cache_read + usage.cache_write;
}

export type RunUsage = { kind: string; model: string; note?: string; tokens: number };

export function runUsages(entries: readonly FileEntry[]): RunUsage[] {
  return entries.flatMap((entry) =>
    entry.type === "usage"
      ? [
          {
            kind: entry.kind,
            model: `${entry.provider}/${entry.model}`,
            ...(entry.note === undefined ? {} : { note: entry.note }),
            tokens: entry.usage.totalTokens
          }
        ]
      : []
  );
}

export function expectNoToolUsage(entries: readonly FileEntry[]): void {
  expect(
    entries.filter(
      (entry) =>
        entry.type === "message" &&
        entry.message.role === "toolResult" &&
        entry.message.toolName === "subagent" &&
        entry.message.usage !== undefined
    )
  ).toEqual([]);
}

export function expectChildUsageOnce(entries: readonly FileEntry[], count: number): void {
  const sorted = (usages: RunUsage[]) =>
    usages.map((usage) => JSON.stringify(usage)).sort((a, b) => a.localeCompare(b));
  const delivered = entries.flatMap((entry): RunUsage[] => {
    if (entry.type !== "custom_message" || entry.customType !== RESULT_MESSAGE) return [];
    const details = detailsSchema.parse(entry.details);

    return [
      {
        kind: RUN_USAGE_KIND,
        model: details.model,
        note: details.description,
        tokens: tokens(details.usage)
      }
    ];
  });

  expectNoToolUsage(entries);
  expect(delivered).toHaveLength(count);
  expect(delivered.every((usage) => usage.tokens > 0)).toBe(true);
  expect(sorted(runUsages(entries))).toEqual(sorted(delivered));
}

export function isResult(record: RpcRecord): boolean {
  return (
    record.type === "message_end" &&
    record.message.role === "custom" &&
    record.message.customType === RESULT_MESSAGE
  );
}

export function replies(text: string): (record: RpcRecord) => boolean {
  return (record) =>
    record.type === "message_end" &&
    record.message.role === "assistant" &&
    contentText(record.message.content).includes(text);
}

export async function taskList(host: Supervisor, offset = 0) {
  return z
    .object({ tasks: z.array(taskRecordSchema) })
    .parse(JSON.parse((await host.command(`list --offset ${offset}`)).message)).tasks;
}

export async function descendantStarted(host: Supervisor, expect: ExpectStatic): Promise<void> {
  await expect
    .poll(async () => (await taskList(host)).some((task) => task.parent_task_id !== null), {
      timeout: STEP_TIMEOUT_MS,
      interval: 25
    })
    .toBe(true);
}
