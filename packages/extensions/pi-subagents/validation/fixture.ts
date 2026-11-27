import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { contentText } from "@earendil-works/pi-ai";
import type { FileEntry } from "@earendil-works/pi-coding-agent";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { expect, type ExpectStatic } from "vite-plus/test";
import { z } from "zod";

import type { RpcRecord } from "../src/child/connection.ts";
import { KILL_GRACE_MS, LATE_USAGE_KIND, RESULT_MESSAGE, STOP_GRACE_MS } from "../src/constants.ts";
import { detailsSchema, type ToolDetails } from "../src/details.ts";
import { taskRecordSchema } from "../src/tasks/records.ts";
import { killFixtureProcesses, remainingProcesses } from "./processes.ts";
import { Supervisor } from "./supervisor.ts";
import { createFixtureWorkspace } from "./workspace.ts";

/**
 * A `maxDepth` and `maxConcurrent` value that gives a stopping descendant at depth 2 more than `STEP_TIMEOUT_MS` of grace: each level below the smaller limit adds `STOP_GRACE_MS + KILL_GRACE_MS` to its supervisor's wait. Within a step, only an immediate stop then ends a subtree that blocks shutdown.
 */
export const LONG_GRACE_LIMIT = 3 + Math.ceil(STEP_TIMEOUT_MS / (STOP_GRACE_MS + KILL_GRACE_MS));

/** Creates a barrier file that a fixture command, child, or scripted model waits for. */
export async function release(
  directory: string,
  name: "exit-release" | "job-release" | "run-release"
) {
  await writeFile(join(directory, "work", name), "");
}

/** Fails the step when `promise` outlives `STEP_TIMEOUT_MS`, so the test still reaches its teardown. */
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

/** Starts supervisors on demand in one workspace; all stop, and no fixture process may remain. */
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

/** A failed stop still lets the workspace's processes and files go. */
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

/** Each background child's usage reaches the totals once: returned with the call, the rest late. */
export function expectChildUsageOnce(entries: readonly FileEntry[], count: number): void {
  let returned = 0;
  let late = 0;
  let full = 0;
  const usage = entries.filter((entry) => entry.type === "usage");

  for (const entry of entries) {
    if (
      entry.type === "message" &&
      entry.message.role === "toolResult" &&
      entry.message.toolName === "subagent"
    )
      returned += entry.message.usage?.totalTokens ?? 0;
    if (entry.type === "usage" && entry.kind === LATE_USAGE_KIND) late += entry.usage.totalTokens;
    if (entry.type === "custom_message" && entry.customType === RESULT_MESSAGE)
      full += tokens(detailsSchema.parse(entry.details).usage);
  }

  expect(usage).toHaveLength(count);
  expect(late).toBeGreaterThan(0);
  expect(returned + late).toBe(full);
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

/** Descendant records reach the supervisor in memory, through the child's updates. */
export async function descendantStarted(host: Supervisor, expect: ExpectStatic): Promise<void> {
  await expect
    .poll(async () => (await taskList(host)).some((task) => task.parent_task_id !== null), {
      timeout: STEP_TIMEOUT_MS,
      interval: 25
    })
    .toBe(true);
}
