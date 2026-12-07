import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { contentText } from "@earendil-works/pi-ai";
import { parseSessionEntries } from "@earendil-works/pi-coding-agent";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { expect, test as caseTest, type ExpectStatic } from "vite-plus/test";
import { z } from "zod";

import { END_ENTRY, RUN_USAGE_KIND, TASKS_MESSAGE } from "../src/constants.ts";
import { detailsSchema, jobDetailsSchema } from "../src/details.ts";
import {
  activeTask,
  expectChildUsageOnce,
  findTask,
  fixture,
  isResult,
  release,
  replies,
  runUsages,
  taskList,
  toolDetails,
  waitForFile,
  withFixture
} from "./fixture.ts";
import { processStat } from "./processes.ts";
import type { Supervisor } from "./supervisor.ts";

const test = caseTest.skipIf(process.platform !== "linux").concurrent;

const extensionErrorSchema = z.object({
  type: z.literal("extension_error"),
  event: z.string(),
  error: z.string()
});

async function zombiePids(directory: string): Promise<number[]> {
  const recorded = await readFile(join(directory, "work", "zombie-pids"), "utf8").catch(() => "");

  return recorded.split(" ").filter(Boolean).map(Number);
}

async function zombieInGroup(directory: string, expect: ExpectStatic): Promise<void> {
  await expect
    .poll(async () => (await zombiePids(directory)).length, { timeout: STEP_TIMEOUT_MS })
    .toBe(2);
  const [parent, zombie] = await zombiePids(directory);

  const inGroup = async () => {
    const [owner, member] = await Promise.all([processStat(parent!), processStat(zombie!)]);
    const starter = owner && (await processStat(owner.ppid));

    return member?.state === "Z" && member.pgrp === starter?.pgrp;
  };

  await expect.poll(inGroup, { timeout: STEP_TIMEOUT_MS }).toBe(true);
}

async function stopZombie(directory: string, expect: ExpectStatic): Promise<void> {
  const pids = await zombiePids(directory);
  if (pids[0] !== undefined && (await processStat(pids[0]))) process.kill(pids[0], "SIGTERM");
  await expect
    .poll(() => Promise.all(pids.map((pid) => processStat(pid))), { timeout: STEP_TIMEOUT_MS })
    .toEqual(pids.map(() => undefined));
}

function zombieTest(
  name: string,
  body: (host: Supervisor, directory: string, expect: ExpectStatic) => Promise<void>,
  options?: Parameters<typeof fixture>[1]
) {
  test(name, async ({ expect }) => {
    await fixture(async (host, directory) => {
      try {
        await body(host, directory, expect);
      } finally {
        await stopZombie(directory, expect);
      }
    }, options);
  });
}

test.each([
  ["idle", "turn_end"],
  ["busy", "settle"]
] as const)(
  "delivers one background completion with prepared %s context and %s delivery",
  async (mode, resultDelivery) => {
    await fixture(
      async (host) => {
        await host.prompt(`background-${mode}`);
        expectChildUsageOnce(await host.entries(), 1);
        await host.request({ type: "prompt", message: "/fixture-reload" });
        const start = host.records.length;
        await host.prompt(`background-${mode}`);
        const initial = (await host.results())[1]!;
        expect(detailsSchema.parse(initial.details)).toMatchObject({
          background: true,
          state: "running"
        });
        const completion = await host.wait(isResult, start);
        expect(completion.type).toBe("message_end");
        await host.wait(replies("background results 1"), start);
        expect(host.records.slice(start).some(replies("background results 2"))).toBe(false);
        expectChildUsageOnce(await host.entries(), 2);
      },
      { settings: { "ext.pi-subagents": { maxConcurrent: 4, maxDepth: 2, resultDelivery } } }
    );
  }
);

test("continues after the first background result while a slower task runs", async () => {
  await fixture(async (host) => {
    const start = host.records.length;
    await host.prompt("background-pair");
    const records = host.records.slice(start);
    const first = records.findIndex(replies("background results 1"));
    const results = records.flatMap((record, index) => (isResult(record) ? [index] : []));
    expect(results).toHaveLength(2);
    expect(first).toBeGreaterThan(results[0]!);
    expect(first).toBeLessThan(results[1]!);
    expect(records.findIndex(replies("background results 2"))).toBeGreaterThan(results[1]!);
    expect(records.filter((record) => record.type === "agent_settled")).toHaveLength(1);
    expect(await host.messages()).toHaveLength(2);
  });
});

test("cancels a background call on turn abort while its child starts, without a later result", async () => {
  await withFixture(
    async (directory, start) => {
      await writeFile(join(directory, "work", "start-hold"), "");
      const host = await start();
      const mark = host.records.length;
      await host.request({ type: "prompt", message: "background-slow" });
      await host.wait(
        (event) =>
          event.type === "tool_execution_update" &&
          toolDetails(event.partialResult)?.state === "running",
        mark
      );
      await host.request({ type: "abort" });
      await host.wait((record) => record.type === "agent_settled", mark);
      const [result] = await host.results();
      expect(detailsSchema.parse(result!.details).state).toBe("cancelled");
      expect(contentText(result!.content)).toContain("Cancelled by turn abort");
      await host.prompt("reply");
      expect(host.records.slice(mark).some(isResult)).toBe(false);
    },
    {
      extensions: [fileURLToPath(new URL("./hold-start.ts", import.meta.url))],
      settings: { "ext.pi-subagents": { maxConcurrent: 4, maxDepth: 2 } }
    }
  );
});

test("ends a background wait on follow-up, steering, and abort without cancelling the task, and delivers a result that arrives during a manual compaction", async () => {
  await fixture(async (host, directory) => {
    await host.reply("background-late");

    for (const streamingBehavior of ["followUp", "steer"] as const) {
      const mark = host.records.length;
      await host.request({ type: "prompt", message: "reply", streamingBehavior });
      await host.wait(replies("Fixture reply"), mark);
      expect(host.records.slice(mark).some(isResult), streamingBehavior).toBe(false);
    }

    const start = host.records.length;
    await host.request({ type: "abort" });
    await host.wait((record) => record.type === "agent_settled", start);
    expect((await taskList(host))[0]?.state).toBe("active");
    await writeFile(join(directory, "work", "compact-hold"), "");
    const compacted = host.request({ type: "compact" });
    await waitForFile(join(directory, "work", "compact-held"));
    await release(directory, "run-release");
    await host.wait(
      (record) =>
        record.type === "entry_appended" &&
        record.entry.type === "custom" &&
        record.entry.customType === END_ENTRY,
      start
    );
    const countedAtEnd = host.records
      .slice(start)
      .some(
        (record) =>
          record.type === "entry_appended" &&
          record.entry.type === "usage" &&
          record.entry.kind === RUN_USAGE_KIND
      );
    await writeFile(join(directory, "work", "compact-release"), "");
    await compacted;
    expect(countedAtEnd).toBe(true);
    await host.wait(isResult, start);
    await host.wait(replies("Idle continuation prepared: true"), start);
    expectChildUsageOnce(await host.entries(), 1);
  });
});

test("retries a failed reply without waiting for background tasks", async () => {
  await fixture(
    async (host, directory) => {
      const start = host.records.length;
      const work = host.prompt("background-retry");
      await host.wait(replies("background results 0"), start);
      await release(directory, "run-release");
      await work;
      const records = host.records.slice(start);
      const retry = records.findIndex((record) => record.type === "auto_retry_start");
      const reply = records.findIndex(replies("background results 0"));
      expect(retry).toBeGreaterThanOrEqual(0);
      expect(reply).toBeGreaterThan(retry);
      expect(reply).toBeLessThan(records.findIndex(isResult));
      expect(records.findIndex(replies("background results 1"))).toBeGreaterThan(reply);
    },
    { settings: { retry: { enabled: true, maxRetries: 1, baseDelayMs: 10 } } }
  );
});

test("aborts an owned task without its result and resumes it later", async () => {
  await fixture(
    async (host) => {
      await host.reply("background-slow");
      const [task] = await taskList(host);
      const aborts = () => host.results("subagent_abort");
      await host.prompt(`abort-id ${task!.task_id}`);
      const aborted = (await aborts()).at(-1)!;
      expect(aborted.isError).toBe(false);
      expect(detailsSchema.parse(aborted.details)).toMatchObject({
        task_id: task!.task_id,
        state: "cancelled"
      });
      expect((await taskList(host))[0]).toMatchObject({ state: "inactive", outcome: "cancelled" });
      await host.prompt(`abort-id ${task!.task_id}`);
      expect(contentText((await aborts()).at(-1)!.content)).toContain("Task is inactive");
      await host.prompt("abort-id 00000000-0000-0000-0000-000000000000");
      expect(contentText((await aborts()).at(-1)!.content)).toContain(
        "Task does not belong to this session"
      );
      await host.prompt(`history-id ${task!.task_id}`);
      expect(detailsSchema.parse((await host.results()).at(-1)!.details)).toMatchObject({
        task_id: task!.task_id,
        state: "completed"
      });
      expect(host.records.some(isResult)).toBe(false);

      const compacted = host.records.length;
      await host.request({ type: "compact" });
      const reminders = await host.messages(TASKS_MESSAGE);
      expect(reminders).toHaveLength(1);
      expect(reminders[0]!.content).toContain(task!.task_id);
      expect(host.records.slice(compacted).some((record) => record.type === "agent_start")).toBe(
        false
      );
      await host.prompt("report-context");
      expect(await host.lastText()).toContain(`<task id="${task!.task_id}"`);
    },
    { maxConcurrent: 1 }
  );
});

zombieTest(
  "reports a descendant's failed process cleanup in the cancelled result and the abort reply",
  async (host, directory, expect) => {
    await host.reply("background-nested-zombie");
    const [task] = await taskList(host);
    await zombieInGroup(directory, expect);
    await host.prompt(`abort-id ${task!.task_id}`);
    const aborted = (await host.results("subagent_abort")).at(-1)!;
    const failure = /force_stop failed: Process group \d+ still has members after SIGKILL/;
    expect(aborted.isError).toBe(true);
    expect(contentText(aborted.content)).toMatch(failure);
    const [record] = await taskList(host);
    expect(record).toMatchObject({ state: "inactive", outcome: "cancelled" });
    expect(record!.error).toMatch(failure);
  }
);

zombieTest(
  "reports a child supervisor's failed job cleanup at its exit in the task result",
  async (host, directory, expect) => {
    const work = host.prompt("delegate-job-zombie");
    await zombieInGroup(directory, expect);
    await release(directory, "run-release");
    await work;
    const [task] = await taskList(host);
    const [job] = parseSessionEntries(await readFile(task!.session_file, "utf8")).flatMap((entry) =>
      entry.type === "message" &&
      entry.message.role === "toolResult" &&
      entry.message.toolName === "job"
        ? [jobDetailsSchema.parse(entry.message.details)]
        : []
    );
    const result = (await host.results()).at(-1)!;
    expect(detailsSchema.parse(result.details).state).toBe("failed");
    expect(contentText(result.content)).toMatch(
      new RegExp(
        `descendant_stop failed .*: job ${job!.job_id}: Process group \\d+ still has members after SIGKILL`
      )
    );
  },
  { settings: { "ext.pi-subagents": { jobs: true } } }
);

zombieTest(
  "saves one background run usage entry on graceful exit even when process cleanup fails, and reports the cleanup failure",
  async (host, directory, expect) => {
    await host.reply("background-group-zombie");
    await zombieInGroup(directory, expect);
    const { sessionFile } = await host.state();
    await host.stop();
    expect(
      runUsages(parseSessionEntries(await readFile(sessionFile!, "utf8"))).map(({ kind }) => kind)
    ).toEqual([RUN_USAGE_KIND]);
    const errors = host.records.flatMap(
      (record) => extensionErrorSchema.safeParse(record).data ?? []
    );
    expect(errors.map(({ event }) => event)).toEqual(["session_shutdown"]);
    expect(errors[0]!.error).toMatch(
      /^Task cleanup failed: task \S+: force_stop failed: Process group \d+ still has members after SIGKILL/
    );
  },
  { maxDepth: 1 }
);

test("promotes foreground work, retains it across turn abort, and counts its usage once when it ends", async () => {
  await fixture(async (host, directory) => {
    const work = host.prompt("promote-pair").catch((error: unknown) => error);
    const task = await activeTask(host, 0, "Promote after usage");
    await host.wait(
      (event) =>
        event.type === "tool_execution_update" &&
        toolDetails(event.partialResult)?.activity === "read"
    );
    await host.command(`background ${task.task_id}`);
    const returned = await host.wait(
      (event) =>
        event.type === "tool_execution_end" && toolDetails(event.result)?.task_id === task.task_id
    );
    if (returned.type !== "tool_execution_end") throw new Error("No promoted result");
    expect(toolDetails(returned.result)).toMatchObject({
      state: "running",
      background: true
    });
    await host.request({ type: "abort" });
    await work;
    const result = (await host.results()).find(
      (item) => detailsSchema.safeParse(item.details).data?.task_id === task.task_id
    )!;
    expect(result.usage).toBeUndefined();
    expect((await host.entries()).filter((entry) => entry.type === "usage")).toEqual([]);
    expect(await findTask(host, task.task_id)).toMatchObject({
      state: "active",
      background: true
    });
    await release(directory, "run-release");
    await host.wait(isResult);
    await host.wait(replies("Idle continuation prepared: true"));
    const entries = await host.entries();
    const [completion] = await host.messages();
    const details = detailsSchema.parse(completion!.details);
    expect(details.usage.input).toBe(20);
    const usage = entries.flatMap((entry) => (entry.type === "usage" ? [entry] : []));
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({
      kind: RUN_USAGE_KIND,
      provider: "subagents-fixture",
      model: "routed/promote-model",
      note: "Promote after usage",
      usage: { input: 20, output: 10, totalTokens: 30 }
    });
    expect(usage[0]!.usage.cost.total).toBeCloseTo(0.002, 9);
    expect((await host.stats()).tokens.total).toBe(60);
  });
});
