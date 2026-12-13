import { access, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { expect, vi } from "vite-plus/test";
import { z } from "zod";

import type { RpcRecord } from "../src/child/rpc-records.ts";
import { END_ENTRY, RUN_ENTRY } from "../src/constants.ts";
import { RESULT_MESSAGE } from "../src/contract.ts";
import { taskRecordSchema } from "../src/tasks/records.ts";
import { fixtureProcesses, killFixtureProcesses, remainingProcesses } from "./processes.ts";
import { Supervisor } from "./supervisor.ts";
import { createFixtureWorkspace } from "./workspace.ts";

export async function release(directory: string) {
  await writeFile(join(directory, "work", "run-release"), "");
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

export function isMessage(customType: string): (record: RpcRecord) => boolean {
  return (record) =>
    record.type === "message_end" &&
    record.message.role === "custom" &&
    record.message.customType === customType;
}

export const isResult = isMessage(RESULT_MESSAGE);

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

export function isRunEntry(entry: SessionEntry): boolean {
  return (
    entry.type === "custom" && (entry.customType === RUN_ENTRY || entry.customType === END_ENTRY)
  );
}
