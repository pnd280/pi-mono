import { execFile } from "node:child_process";
import { access, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { contentText } from "@earendil-works/pi-ai";
import type { FileEntry, SessionEntry } from "@earendil-works/pi-coding-agent";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { expect, vi, type ExpectStatic } from "vite-plus/test";
import { z } from "zod";

import type { RpcRecord } from "../src/child/rpc-records.ts";
import {
  END_ENTRY,
  JOB_END_ENTRY,
  KILL_GRACE_MS,
  RESULT_MESSAGE,
  RUN_ENTRY,
  RUN_USAGE_KIND,
  STOP_GRACE_MS
} from "../src/constants.ts";
import { detailsSchema, type ToolDetails } from "../src/details.ts";
import { runRecordSchema, taskRecordSchema } from "../src/tasks/records.ts";
import { fixtureProcesses, killFixtureProcesses, remainingProcesses } from "./processes.ts";
import { Supervisor } from "./supervisor.ts";
import { createFixtureWorkspace, fixtureLaunch } from "./workspace.ts";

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

export async function withPrint(
  args: (directory: string) => string[],
  body: (run: Promise<{ stdout: string }>, directory: string) => Promise<void>,
  options: Parameters<typeof createFixtureWorkspace>[0] = {}
): Promise<void> {
  const directory = await createFixtureWorkspace(options);

  try {
    const launch = await fixtureLaunch(directory);
    const run = promisify(execFile)(
      launch.command,
      [...launch.args, "--print", ...args(directory)],
      { ...launch.options, timeout: STEP_TIMEOUT_MS }
    );
    run.child.stdin?.end();
    await body(run, directory);
    expect(await remainingProcesses(directory)).toEqual([]);
  } finally {
    await killFixtureProcesses(directory);
    await rm(directory, { recursive: true, force: true });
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

type RunUsage = { kind: string; model: string; note?: string; tokens: number };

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

export function isMessage(customType: string): (record: RpcRecord) => boolean {
  return (record) =>
    record.type === "message_end" &&
    record.message.role === "custom" &&
    record.message.customType === customType;
}

export const isResult = isMessage(RESULT_MESSAGE);

export function isJobEnd(record: RpcRecord): boolean {
  return (
    record.type === "entry_appended" &&
    record.entry.type === "custom" &&
    record.entry.customType === JOB_END_ENTRY
  );
}

export function replies(text: string): (record: RpcRecord) => boolean {
  return (record) =>
    record.type === "message_end" &&
    record.message.role === "assistant" &&
    contentText(record.message.content).includes(text);
}

function runRecord(record: RpcRecord) {
  return record.type === "entry_appended" &&
    record.entry.type === "custom" &&
    record.entry.customType === RUN_ENTRY
    ? runRecordSchema.safeParse(record.entry.data).data
    : undefined;
}

export async function activeTask(host: Supervisor, after = 0, description?: string) {
  const record = await host.wait((event) => {
    const run = runRecord(event);

    return run !== undefined && (description === undefined || run.description === description);
  }, after);

  const run = runRecord(record);
  if (!run) throw new Error("Missing active task");

  return run;
}

const resultDetails = z.object({ details: detailsSchema });

export function toolDetails(result: unknown): ToolDetails | undefined {
  return resultDetails.safeParse(result).data?.details;
}

export async function waitForFile(path: string): Promise<void> {
  await vi.waitFor(() => access(path), { timeout: STEP_TIMEOUT_MS, interval: 25 });
}

export async function waitForCommand(
  directory: string,
  matches: (command: string) => boolean
): Promise<void> {
  await vi.waitFor(
    async () => {
      if (!(await fixtureProcesses(directory)).some(({ command }) => matches(command)))
        throw new Error("The fixture command did not start");
    },
    { timeout: STEP_TIMEOUT_MS, interval: 25 }
  );
}

export async function taskList(host: Supervisor, offset = 0) {
  return z
    .object({ tasks: z.array(taskRecordSchema) })
    .parse(JSON.parse((await host.command(`list --offset ${offset}`)).message)).tasks;
}

export async function findTask(host: Supervisor, id: string) {
  for (let offset = 0; ;) {
    const tasks = await taskList(host, offset);
    const task = tasks.find((item) => item.task_id === id);
    if (task || tasks.length === 0) return task;
    offset += tasks.length;
  }
}

export async function descendantStarted(host: Supervisor, expect: ExpectStatic): Promise<void> {
  await expect
    .poll(async () => (await taskList(host)).some((task) => task.parent_task_id !== null), {
      timeout: STEP_TIMEOUT_MS,
      interval: 25
    })
    .toBe(true);
}

export function isRunEntry(entry: SessionEntry): boolean {
  return (
    entry.type === "custom" && (entry.customType === RUN_ENTRY || entry.customType === END_ENTRY)
  );
}

export async function waitForBash(host: Supervisor): Promise<void> {
  await host.wait(
    (event) =>
      event.type === "tool_execution_update" &&
      event.toolName === "subagent" &&
      toolDetails(event.partialResult)?.activity === "bash"
  );
}
