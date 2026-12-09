import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { contentText } from "@earendil-works/pi-ai";
import { parseSessionEntries, SessionManager } from "@earendil-works/pi-coding-agent";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { describe, test } from "vite-plus/test";

import { RESULT_MESSAGE } from "../src/constants.ts";
import { detailsSchema } from "../src/details.ts";
import {
  isResult,
  isRunEntry,
  release,
  taskList,
  waitForCommand,
  waitForFile,
  withFixture
} from "./fixture.ts";
import { fixtureProcesses } from "./processes.ts";
import type { Supervisor } from "./supervisor.ts";

const FOREIGN = "Task does not belong to this session";

async function lastResult(host: Supervisor) {
  const result = (await host.results()).at(-1)!;

  return { error: result.isError, text: contentText(result.content) };
}

describe.skipIf(process.platform !== "linux").concurrent("task ownership", () => {
  test("accepts input only from the owner, delivers a descendant's result to its owner, and lets only the direct owner resume it", async ({
    expect
  }) => {
    await withFixture(async (directory, start) => {
      const host = await start();
      const foreign = await start();
      await host.reply("background-owner");
      await expect
        .poll(async () => (await taskList(host)).find((task) => task.parent_task_id)?.state, {
          timeout: STEP_TIMEOUT_MS
        })
        .toBe("active");
      const [owner, child] = await taskList(host);
      expect(child!.parent_task_id).toBe(owner!.task_id);

      await foreign.prompt(`update-id ${child!.task_id}`);
      expect(await lastResult(foreign)).toEqual({ error: true, text: FOREIGN });

      const after = host.records.length;
      const update = host.prompt(`update-id ${child!.task_id}`);
      await host.wait(
        (record) =>
          record.type === "message_end" &&
          record.message.role === "toolResult" &&
          record.message.toolName === "subagent",
        after
      );
      await release(directory);
      await update;
      expect((await lastResult(host)).text).toContain("Background task updated");
      await host.wait(isResult);
      const [completion, ...extra] = await host.messages();
      expect(extra).toEqual([]);
      expect(detailsSchema.parse(completion!.details).task_id).toBe(owner!.task_id);
      expect(contentText(completion!.content)).toContain(
        "Input occurrences: 1; earlier context: true"
      );
      await expect
        .poll(async () => (await taskList(host)).map((task) => task.state), {
          timeout: STEP_TIMEOUT_MS
        })
        .toEqual(["inactive", "inactive"]);
      const delivered = parseSessionEntries(await readFile(owner!.session_file, "utf8")).flatMap(
        (entry) =>
          entry.type === "custom_message" && entry.customType === RESULT_MESSAGE
            ? [detailsSchema.parse(entry.details).task_id]
            : []
      );
      expect(delivered).toEqual([child!.task_id]);

      const saved = await readFile(child!.session_file, "utf8");
      const ownerBytes = await readFile(owner!.session_file, "utf8");
      await host.prompt(`update-id ${child!.task_id}`);
      expect(await lastResult(host)).toEqual({
        error: true,
        text: expect.stringContaining("Only direct tasks can be resumed") as unknown
      });
      await foreign.prompt(`resume-id ${owner!.task_id}`);
      expect(await lastResult(foreign)).toEqual({ error: true, text: FOREIGN });
      const notice = await foreign.command(`abort ${owner!.task_id}`);
      expect([notice.notifyType, JSON.parse(notice.message)]).toEqual([
        "error",
        { error: FOREIGN }
      ]);
      expect(await taskList(foreign)).toEqual([]);
      expect(await readFile(child!.session_file, "utf8")).toBe(saved);
      expect(await readFile(owner!.session_file, "utf8")).toBe(ownerBytes);

      await host.prompt(`owner-resume ${owner!.task_id} ${child!.task_id}`);
      expect((await lastResult(host)).text).toContain("Input occurrences: 2");
      expect((await readFile(child!.session_file, "utf8")).startsWith(saved)).toBe(true);
    });
  });

  test("resumes the selected run in the same child file, and lets one process at a time write it, also after its supervisor is killed", async ({
    expect
  }) => {
    await withFixture(async (directory, start) => {
      const first = await start();
      await first.prompt("delegate-remember");
      const [task] = await taskList(first);
      const selected = (await first.entries()).filter(isRunEntry).at(-1)!.id;
      await first.prompt(`resume-id ${task!.task_id}`);
      const later = await readFile(task!.session_file, "utf8");
      await first.request({ type: "prompt", message: `/fixture-tree ${selected}` });
      expect(await taskList(first)).toEqual([task]);

      const shown = await first.command(`show ${task!.task_id}`);
      expect(shown.notifyType).toBe("info");
      expect(shown.message).toContain("remember");
      expect(shown.message).not.toContain("recall");
      expect(await readFile(task!.session_file, "utf8")).toBe(later);

      await first.prompt(`history-id ${task!.task_id}`);
      const history = (await lastResult(first)).text;
      expect(history).toContain("remember");
      expect(history).not.toContain("recall");
      expect(await taskList(first)).toMatchObject([
        { task_id: task!.task_id, session_id: task!.session_id, session_file: task!.session_file }
      ]);
      expect((await readFile(task!.session_file, "utf8")).startsWith(later)).toBe(true);

      const second = await start({ fork: (await first.state()).sessionFile! });
      const others = async () =>
        (await fixtureProcesses(directory)).filter(
          ({ pid }) => pid !== second.connection.process.pid
        );

      const rejected = async () => {
        const held = await readFile(task!.session_file);
        await second.prompt(`history-id ${task!.task_id}`);
        expect(await lastResult(second)).toEqual({
          error: true,
          text: expect.stringContaining("Task is running in another process") as unknown
        });
        expect(await readFile(task!.session_file)).toEqual(held);
      };

      const work = first.prompt(`stubborn-id ${task!.task_id}`).catch((error: unknown) => error);
      await waitForCommand(directory, (command) => command.includes("sleep 600"));
      await rejected();

      first.connection.process.kill("SIGKILL");
      await first.connection.closed;
      await work;
      await waitForFile(join(directory, "work", "shutdown-ready"));
      await rejected();

      for (const { pid } of await others()) process.kill(pid, "SIGKILL");

      await expect.poll(others, { timeout: STEP_TIMEOUT_MS }).toEqual([]);
      await second.prompt(`history-id ${task!.task_id}`);
      expect(detailsSchema.parse((await second.results()).at(-1)!.details).state).toBe("completed");
      expect(
        (await readdir(dirname(task!.session_file))).filter((name) => name.endsWith(".lease"))
      ).toEqual([]);
    });
  });

  test("stops an owned task on tree navigation, and keeps its result out of the replacement binding", async ({
    expect
  }) => {
    await withFixture(async (directory, start) => {
      const host = await start();
      await host.prompt("reply");
      const anchor = (await host.entries()).at(-1)!.id;
      const after = host.records.length;
      await host.reply("background-isolated");
      await host.request({ type: "abort" });
      await host.wait((record) => record.type === "agent_settled", after);
      const [task] = await taskList(host);
      expect(task!.state).toBe("active");
      const runs = (await host.entries()).filter(isRunEntry);
      expect(runs).not.toEqual([]);

      const navigation = host.request({ type: "prompt", message: `/fixture-tree ${anchor}` });
      await expect
        .poll(
          async () =>
            (await fixtureProcesses(directory)).filter(
              ({ pid }) => pid !== host.connection.process.pid
            ),
          { timeout: STEP_TIMEOUT_MS }
        )
        .toEqual([]);
      await navigation;
      await release(directory);
      expect(await taskList(host)).toEqual([]);
      expect((await host.entries()).filter(isRunEntry)).toEqual(runs);

      await host.prompt("report-context");
      expect(
        (await host.messages()).filter(
          (message) => detailsSchema.parse(message.details).task_id === task!.task_id
        )
      ).toEqual([]);
      expect(await host.lastText()).not.toContain("background-isolated");
      const branch = SessionManager.open((await host.state()).sessionFile!).getBranch();
      expect(JSON.stringify(branch)).not.toContain("background-isolated");
      expect(branch.filter(isRunEntry)).toEqual([]);
    });
  });
});
