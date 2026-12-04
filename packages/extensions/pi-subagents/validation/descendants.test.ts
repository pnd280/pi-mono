import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";

import { contentText } from "@earendil-works/pi-ai";
import { parseSessionEntries } from "@earendil-works/pi-coding-agent";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { expect, test as caseTest, vi } from "vite-plus/test";
import { z } from "zod";

import { DEPTH_ENV, RESULT_MESSAGE, RUN_ENTRY, TASK_ID_ENV } from "../src/constants.ts";
import { detailsSchema } from "../src/details.ts";
import { runRecordSchema } from "../src/tasks/records.ts";
import {
  descendantStarted,
  expectChildUsageOnce,
  fixture,
  LONG_GRACE_LIMIT,
  taskList,
  withFixture
} from "./fixture.ts";
import { fixtureProcesses, remainingProcesses } from "./processes.ts";
import { Supervisor } from "./supervisor.ts";

const test = caseTest.skipIf(process.platform !== "linux").concurrent;

async function processesWith(directory: string, name: string, value: string): Promise<number[]> {
  const found = await Promise.all(
    (await fixtureProcesses(directory)).map(async ({ pid }) => {
      const environment = await readFile(`/proc/${pid}/environ`, "utf8").catch(() => "");

      return environment.split("\0").includes(`${name}=${value}`) ? [pid] : [];
    })
  );

  return found.flat();
}

test("delivers background results in a child after a final error without retry", async () => {
  await fixture(async (host) => {
    await host.prompt("nested-error");
    const result = (await host.results()).at(-1)!;
    expect(detailsSchema.parse(result.details).state).toBe("completed");
    expect(contentText(result.content)).toContain("background results 1");
  });
});

test("rejects nested capacity immediately and observes registration depth", async () => {
  await fixture(
    async (host) => {
      await host.prompt("nested-capacity");
      expect(contentText((await host.results()).at(-1)!.content)).toContain(
        "capacity reached (1 subagents running); do the work yourself"
      );
      await host.prompt("delegate-reply");
      expect(detailsSchema.parse((await host.results()).at(-1)!.details).state).toBe("completed");
    },
    { maxConcurrent: 1 }
  );
  await fixture(
    async (host) => {
      await host.prompt("nested-depth");
      expect(contentText((await host.results()).at(-1)!.content)).toContain(
        "subagent available: false"
      );
      await host.prompt("nested-failure");
      const recovered = contentText((await host.results()).at(-1)!.content);
      expect(recovered).toContain("new_session failed");
      expect(recovered).toContain("Fixture reply");
      expect(recovered).not.toContain("capacity reached");
    },
    { maxConcurrent: 2 }
  );
});

test("keeps whole-tree capacity after a child repeats a slot request", async ({ expect }) => {
  await fixture(
    async (host, directory) => {
      await host.prompt("delegate-duplicate-slot");
      expect(detailsSchema.parse((await host.results()).at(-1)!.details).state).toBe("completed");
      const work = host.prompt("capacity-held").catch((error: unknown) => error);
      await expect
        .poll(
          async () =>
            (await taskList(host)).filter(
              (task) => task.state === "active" && task.description.endsWith("capacity task")
            ).length,
          { timeout: STEP_TIMEOUT_MS, interval: 25 }
        )
        .toBe(3);
      for (const index of [1, 2, 3])
        await writeFile(join(directory, "work", `capacity-release-${index}`), "");
      expect(await work).toBeUndefined();
      const states = (await host.results()).map(
        (result) => detailsSchema.parse(result.details).state
      );
      expect(states.slice(-4)).toEqual(["completed", "completed", "completed", "completed"]);
    },
    { settings: { "ext.pi-subagents": { maxConcurrent: 3, maxQueued: 1 } } }
  );
});

test("retains the child depth limit when a child session resumes and reloads", async () => {
  await withFixture(async (_directory, start) => {
    const subagentTools = async (host: Supervisor) => {
      await host.prompt("report-subagent-tools");
      const response = await host.request({ type: "get_last_assistant_text" });

      return response.command === "get_last_assistant_text" ? response.data.text : "";
    };

    const first = await start({ depth: 1 });
    expect(await subagentTools(first)).toBe("subagent tools: true true");
    const { sessionId } = await first.state();
    await first.stop();
    const below = await start({ sessionId, depth: 1 });
    expect(await subagentTools(below)).toBe("subagent tools: true true");
    await below.stop();
    const atLimit = await start({ sessionId, depth: 2 });
    expect(await subagentTools(atLimit)).toBe("subagent tools: false false");
    await atLimit.request({ type: "prompt", message: "/fixture-reload" });
    expect(await subagentTools(atLimit)).toBe("subagent tools: false false");
  });
});

test.for(["user abort", "turn abort", "shutdown", "SIGKILL", "blocked shutdown"])(
  "stops a settling subtree on %s",
  async (action, { expect }) => {
    const limits =
      action === "turn abort"
        ? { maxConcurrent: LONG_GRACE_LIMIT, maxDepth: LONG_GRACE_LIMIT }
        : {};
    await fixture(async (host, directory) => {
      const work = host
        .prompt(
          action === "blocked shutdown" || action === "turn abort"
            ? "nested-stubborn"
            : "nested-slow"
        )
        .catch((error: unknown) => error);
      await descendantStarted(host, expect);

      if (action === "blocked shutdown" || action === "turn abort") {
        for (let index = 0; index < STEP_TIMEOUT_MS / 25; index++) {
          const processes = await remainingProcesses(directory, 0);
          if (processes.some((process) => process.command.includes("sleep 600"))) break;
          if (index === STEP_TIMEOUT_MS / 25 - 1)
            throw new Error("Stubborn descendant did not start");
          await setTimeout(25);
        }
      }

      if (action === "turn abort") {
        const abort = host.request({ type: "abort" });
        await expect
          .poll(
            async () =>
              (await fixtureProcesses(directory)).filter(
                ({ pid }) => pid !== host.connection.process.pid
              ),
            { timeout: STEP_TIMEOUT_MS }
          )
          .toEqual([]);
        await abort;
      } else if (action === "SIGKILL") host.connection.process.kill("SIGKILL");
      else if (action === "shutdown") host.connection.closeInput();
      else {
        await host.command(`abort ${(await taskList(host))[0]!.task_id}`);
      }

      await work;

      if (action === "shutdown" || action === "SIGKILL") {
        await host.stop();
        expect(await remainingProcesses(directory)).toEqual([]);
      } else {
        const tasks = await taskList(host);
        expect(tasks.every((task) => task.state === "inactive")).toBe(true);
      }
    }, limits);
  }
);

test("routes nested dialogs and reconstructs descendant ownership after restart", async () => {
  await fixture(async (host, directory) => {
    const work = host.prompt("nested-dialog");
    const dialog = await host.wait(
      (event) => event.type === "extension_ui_request" && event.method === "confirm"
    );
    if (dialog.type !== "extension_ui_request" || dialog.method !== "confirm")
      throw new Error("No nested dialog");
    expect(dialog.title).toContain(
      "[subagent: Fixture nested-dialog] [subagent: Fixture dialog task]"
    );
    await host.connection.respond({
      type: "extension_ui_response",
      id: dialog.id,
      confirmed: true
    });
    await work;
    expect(contentText((await host.results())[0]!.content)).toContain("Dialog accepted");
    const tasks = await taskList(host);
    expect(tasks).toHaveLength(2);
    expect(tasks[1]?.parent_task_id).toBe(tasks[0]?.task_id);
    const state = await host.state();
    await host.stop();
    const resumed = await Supervisor.start(directory, { sessionId: state.sessionId });

    try {
      expect(JSON.parse((await resumed.command("list")).message)).toMatchObject({
        tasks
      });
      expect((await resumed.command(`abort ${tasks[1]!.task_id}`)).notifyType).toBe("error");
    } finally {
      await resumed.stop();
    }
  });
});

test("settles a child after its grandchild, keeps earlier descendants, and shows no starting descendant as stopped", async ({
  expect
}) => {
  await fixture(
    async (host, directory) => {
      await writeFile(join(directory, "work", "result-hold"), "");
      const work = host.prompt("nested-background").catch((error: unknown) => error);

      try {
        await expect
          .poll(
            async () =>
              (await taskList(host)).find((task) => task.parent_task_id === null)?.usage?.input,
            { timeout: STEP_TIMEOUT_MS, interval: 25 }
          )
          .toBe(30);
      } finally {
        await writeFile(join(directory, "work", "result-release"), "");
      }

      expect(await work).toBeUndefined();
      const result = (await host.results()).at(-1)!;
      expect(detailsSchema.parse(result.details).state).toBe("completed");
      expect(contentText(result.content)).toContain("background results 1");
      expect(contentText(result.content)).toContain("Fixture reply");
      const supervisorEntries = await host.entries();
      expect(
        supervisorEntries.filter(
          (entry) => entry.type === "custom_message" && entry.customType === RESULT_MESSAGE
        )
      ).toHaveLength(0);
      const delegated = (await taskList(host)).find(
        (task) => task.task_id === detailsSchema.parse(result.details).task_id
      )!;
      const entries = parseSessionEntries(await readFile(delegated.session_file, "utf8"));
      expectChildUsageOnce(entries, 1);
      expect(result.usage).toBeUndefined();
      const usage = supervisorEntries.flatMap((entry) =>
        entry.type === "usage" ? [entry.usage] : []
      );
      expect(usage).toMatchObject([{ totalTokens: 60 }]);
      expect(usage[0]!.cost.total).toBeCloseTo(0.004, 9);
      expect(delegated.usage).toEqual({
        input: 40,
        output: 20,
        cache_read: 0,
        cache_write: 0,
        cost: 0.004
      });
      const { sessionId } = await host.state();
      await host.stop();
      const restarted = await Supervisor.start(directory, { sessionId });

      try {
        const [owner, earlier] = await taskList(restarted);
        expect(earlier).toMatchObject({ parent_task_id: owner!.task_id, outcome: "completed" });
        const work = restarted.prompt(`extend-id ${owner!.task_id}`);
        await expect
          .poll(async () => (await processesWith(directory, DEPTH_ENV, "3")).length, {
            timeout: STEP_TIMEOUT_MS,
            interval: 5
          })
          .toBeGreaterThan(0);
        const [pid] = await processesWith(directory, TASK_ID_ENV, owner!.task_id);
        process.kill(pid!, "SIGSTOP");
        let childId: string | undefined;
        let grandchild: string | undefined;

        try {
          const child = (await taskList(restarted)).find(
            (task) => task.parent_task_id === owner!.task_id && task.state === "active"
          )!;
          childId = child.task_id;

          grandchild = await vi.waitFor(
            async () => {
              const run = parseSessionEntries(await readFile(child.session_file, "utf8")).find(
                (entry) => entry.type === "custom" && entry.customType === RUN_ENTRY
              );
              if (run?.type !== "custom") throw new Error("The child file names no grandchild");

              return runRecordSchema.parse(run.data).task_id;
            },
            { timeout: STEP_TIMEOUT_MS, interval: 10 }
          );

          const tasks = await taskList(restarted);
          expect(
            tasks.filter((task) => task.state === "inactive" && task.ended_at === null)
          ).toEqual([]);
          expect(tasks.find((task) => task.task_id === earlier!.task_id)).toEqual(earlier);
          expect(tasks.some((task) => task.task_id === grandchild)).toBe(false);
        } finally {
          process.kill(pid!, "SIGCONT");
        }

        await work;
        const tasks = await taskList(restarted);
        expect(tasks.find((task) => task.task_id === earlier!.task_id)).toEqual(earlier);
        expect(tasks.find((task) => task.task_id === grandchild)).toMatchObject({
          parent_task_id: childId,
          outcome: "completed"
        });
      } finally {
        await restarted.stop();
      }
    },
    { maxDepth: 3 }
  );
});

test("routes promotion to the owner and frees subtree capacity for queued top-level work", async ({
  expect
}) => {
  await fixture(
    async (host, directory) => {
      const initial = host.reply("nested-foreground");
      await descendantStarted(host, expect);
      const tasks = await taskList(host);
      const [child, grandchild] = tasks;
      expect(tasks).toHaveLength(2);
      const other = await Supervisor.start(directory);

      try {
        for (const command of ["background", "abort"]) {
          const notice = await other.command(`${command} ${grandchild!.task_id}`);
          expect(notice.notifyType).toBe("error");
          expect(JSON.parse(notice.message)).toEqual({
            error: "Task does not belong to this session"
          });
        }
      } finally {
        await other.stop();
      }

      expect((await taskList(host))[1]).toMatchObject({
        task_id: grandchild!.task_id,
        state: "active",
        background: false
      });
      expect((await host.command(`background ${grandchild!.task_id}`)).notifyType).toBe("info");
      expect((await taskList(host))[1]).toMatchObject({
        task_id: grandchild!.task_id,
        background: true
      });
      await host.command(`background ${child!.task_id}`);
      await initial;
      const after = host.records.length;
      const queued = host.prompt("delegate-reply");
      await host.wait(
        (event) =>
          event.type === "tool_execution_update" &&
          z.object({ details: detailsSchema }).safeParse(event.partialResult).data?.details
            .state === "queued",
        after
      );
      expect(
        z.object({ total: z.number() }).parse(JSON.parse((await host.command("list")).message))
          .total
      ).toBe(2);
      await host.command(`abort ${child!.task_id}`);
      await queued;
      const result = (await host.results()).at(-1)!;
      expect(detailsSchema.parse(result.details).state).toBe("completed");
      const records = await taskList(host);
      expect(records).toHaveLength(3);
      expect(records.every((task) => task.state === "inactive")).toBe(true);
    },
    { maxConcurrent: 2 }
  );
});
