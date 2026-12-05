import { access, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { test as caseTest, type ExpectStatic } from "vite-plus/test";
import { z } from "zod";

import type { RpcRecord } from "../src/child/rpc-records.ts";
import { JOB_END_ENTRY } from "../src/constants.ts";
import { release, replies, taskList, withFixture } from "./fixture.ts";
import { RUN_HELD } from "./provider.ts";
import type { Supervisor } from "./supervisor.ts";

const test = caseTest.skipIf(process.platform !== "linux").concurrent;

const cancelChange = fileURLToPath(new URL("./cancel-change.ts", import.meta.url));

async function leaf(host: Supervisor): Promise<string | null> {
  const response = await host.request({ type: "get_tree" });
  if (response.command !== "get_tree") throw new Error("Missing supervisor tree");

  return response.data.leafId;
}

async function notification(host: Supervisor, command: string): Promise<string> {
  const mark = host.records.length;
  await host.request({ type: "prompt", message: `/subagents ${command}` });

  return (
    host.records
      .slice(mark)
      .flatMap((record) =>
        record.type === "extension_ui_request" && record.method === "notify" ? [record] : []
      )[0]?.message ?? "(no notification)"
  );
}

function isJobEnd(record: RpcRecord): boolean {
  return (
    record.type === "entry_appended" &&
    record.entry.type === "custom" &&
    record.entry.customType === JOB_END_ENTRY
  );
}

async function expectTasksWork(
  host: Supervisor,
  expect: ExpectStatic,
  taskId: string,
  firstCall: string,
  label: string
): Promise<void> {
  expect.soft(await notification(host, "list"), `/subagents list after ${label}`).toContain(taskId);
  await host.prompt("delegate-reply");
  const second = (await host.results()).at(-1)!;
  expect(second.toolCallId).not.toBe(firstCall);
  expect(second.isError).toBe(false);
}

test("keeps tasks and delivers waiting job results once after cancelled navigations and forks", async ({
  expect
}) => {
  await withFixture(
    async (directory, start) => {
      const host = await start();
      await host.prompt("reply");
      const anchor = (await host.entries()).at(-1)!.id;

      await host.prompt("delegate-reply");
      const first = (await host.results()).at(-1)!;
      expect(first.isError).toBe(false);
      const [task] = await taskList(host);
      expect(task?.state).toBe("inactive");
      const before = await leaf(host);
      await host.request({ type: "prompt", message: `/fixture-tree ${anchor}` });
      expect(await leaf(host)).toBe(before);
      await expectTasksWork(
        host,
        expect,
        task!.task_id,
        first.toolCallId,
        "the cancelled navigation"
      );

      const beforeFork = (await host.results()).at(-1)!;
      const { sessionId } = await host.state();
      await host.request({ type: "prompt", message: `/fixture-parent-fork ${anchor}` });
      expect((await host.state()).sessionId).toBe(sessionId);
      await expectTasksWork(
        host,
        expect,
        task!.task_id,
        beforeFork.toolCallId,
        "the cancelled fork"
      );

      await host.prompt("job-barrier");
      expect(await host.jobResults()).toHaveLength(0);
      await host.request({ type: "prompt", message: `/fixture-tree ${anchor}` });
      const navigated = host.records.length;
      await release(directory, "job-release");
      await host.wait(isJobEnd, navigated);
      const listed = z
        .object({ jobs: z.array(z.object({ outcome: z.string().nullable() })) })
        .parse(JSON.parse(await notification(host, "jobs")));
      expect(listed.jobs).toEqual([{ outcome: "completed" }]);
      expect(await host.jobResults()).toHaveLength(0);
      await host.prompt("reply");
      expect(await host.jobResults()).toHaveLength(1);

      await rm(join(directory, "work", "job-release"));
      const after = host.records.length;
      await host.reply("held-job-barrier");
      expect(host.records.slice(after).some(replies("background results 0"))).toBe(true);
      await expect
        .poll(
          () =>
            access(join(directory, "work", RUN_HELD)).then(
              () => true,
              () => false
            ),
          { timeout: STEP_TIMEOUT_MS }
        )
        .toBe(true);
      expect(host.records.slice(after).some((record) => record.type === "agent_settled")).toBe(
        false
      );
      await host.request({ type: "prompt", message: `/fixture-parent-fork ${anchor}` });
      await host.wait((record) => record.type === "agent_settled", after);
      expect(host.records.slice(after).some(isJobEnd)).toBe(false);
      const ended = host.records.length;
      await release(directory, "job-release");
      await host.wait(isJobEnd, ended);
      expect(await host.jobResults()).toHaveLength(1);
      await host.prompt("reply");
      expect(await host.jobResults()).toHaveLength(2);
    },
    { extensions: [cancelChange], settings: { "ext.pi-subagents": { jobs: true } } }
  );
});
