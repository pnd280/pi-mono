import { existsSync } from "node:fs";
import { appendFile, readFile, stat, writeFile } from "node:fs/promises";

import { contentText } from "@earendil-works/pi-ai";
import { parseSessionEntries } from "@earendil-works/pi-coding-agent";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { test as caseTest } from "vite-plus/test";
import { z } from "zod";

import { END_ENTRY, SESSION_MAX_BYTES } from "../src/constants.ts";
import { detailsSchema } from "../src/details.ts";
import { findTask, isResult, release, taskList, waitForCommand, withFixture } from "./fixture.ts";
import { PADDED_PROMPT_BYTES } from "./provider.ts";

const test = caseTest.skipIf(process.platform !== "linux").concurrent;

const pageSchema = z.object({
  task_id: z.string(),
  cursor: z.string().nullable(),
  items: z.array(z.object({ type: z.enum(["user", "assistant", "tools"]), text: z.string() })),
  more: z.boolean().optional(),
  omitted: z.number().optional(),
  usage: z.object({ input: z.number(), output: z.number(), cost: z.number() })
});

test("pages tool summaries on the selected ancestry once without modifying the child, and shows the last text after an abort", async ({
  expect
}) => {
  await withFixture(async (directory, start) => {
    const host = await start();
    await host.reply("background-digest");
    const id = detailsSchema.parse((await host.results())[0]!.details).task_id!;

    const show = async (options = "") => {
      const notification = await host.command(`show ${id} ${options}`);
      expect(notification.notifyType).toBe("info");

      return pageSchema.parse(JSON.parse(notification.message));
    };

    const walk = async (start: string, exact: boolean) => {
      const items = [];
      let cursor = start;
      let more: boolean | undefined = true;

      for (let index = 0; more && index < 10; index++) {
        const page = await show(`--since ${cursor} --limit 1`);

        if (exact) {
          expect(page.items).toHaveLength(1);
          expect(page.cursor).not.toBeNull();
          expect(page.cursor).not.toBe(cursor);
        } else expect(page.items.length).toBeLessThanOrEqual(1);
        items.push(...page.items);
        cursor = page.cursor!;
        more = page.more;
      }

      return { items, cursor, more };
    };

    await expect
      .poll(() => existsSync(`${directory}/work/digest-ready`), { timeout: STEP_TIMEOUT_MS })
      .toBe(true);
    const early = await show();
    expect(early.items).toEqual([{ type: "user", text: "activity-digest" }]);
    const file = (await taskList(host))[0]!.session_file;
    expect(
      parseSessionEntries(await readFile(file, "utf8")).find(
        (entry) => entry.type !== "session" && entry.id === early.cursor
      )
    ).toMatchObject({
      type: "message",
      message: {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "DO_NOT_SHOW_THINKING" },
          {
            type: "toolCall",
            id: "shared-activity-call",
            name: "read",
            arguments: { path: ".pi-subagents-fixture" }
          }
        ]
      }
    });
    await writeFile(`${directory}/work/digest-release`, "release");
    await host.wait(isResult);
    const completed = await show();
    expect(completed.items).toEqual([
      { type: "user", text: "activity-digest" },
      { type: "tools", text: "read ×1" },
      { type: "assistant", text: "Activity fixture finished" }
    ]);
    expect(completed.usage).toMatchObject({ input: 20, output: 10, cost: 0.002 });

    const later = await show(`--since ${early.cursor}`);
    expect([...early.items, ...later.items]).toEqual(completed.items);
    expect(later.more).toBe(false);
    const pages = await walk(
      parseSessionEntries(await readFile(file, "utf8")).find((entry) => entry.type !== "session")!
        .id,
      true
    );
    expect(pages.more).toBe(false);
    expect(pages.items).toEqual(completed.items);

    await host.prompt(`digest-compact ${id}`);
    const compacted = await show();
    expect(compacted.items.slice(0, completed.items.length)).toEqual(completed.items);
    const listed = (await taskList(host))[0]!.usage;

    for (const usage of [compacted.usage, listed]) {
      expect(usage).toMatchObject({ input: 37, output: 18 });
      expect(usage?.cost).toBeCloseTo(0.004, 9);
    }

    expect(
      (await show(`--since ${completed.cursor}`)).items.filter((item) => item.type === "tools")
    ).toEqual([]);

    const firstEnd = (await host.entries()).find(
      (entry) => entry.type === "custom" && entry.customType === END_ENTRY
    )!;
    await host.request({ type: "prompt", message: `/fixture-tree ${firstEnd.id}` });
    expect(JSON.parse((await host.command(`show ${id} --last`)).message)).toMatchObject({
      task_id: id,
      state: "inactive",
      text: "Activity fixture finished"
    });
    await host.prompt(`resume-id ${id}`);
    const task = (await taskList(host))[0]!;
    const before = await readFile(task.session_file, "utf8");
    const entries = parseSessionEntries(before).filter((entry) => entry.type !== "session");
    const { items: seen, cursor } = await walk(entries[0]!.id, false);

    expect(seen).toEqual([
      ...completed.items,
      { type: "user", text: "recall" },
      { type: "assistant", text: "No earlier fixture seed" }
    ]);
    const latest = await show("--limit 1");
    expect(latest.omitted).toBe(4);
    expect(latest.usage).toMatchObject({ input: 30, output: 15, cost: 0.003 });
    const last: unknown = JSON.parse((await host.command(`show ${id} --last`)).message);
    expect(last).toEqual({
      task_id: id,
      state: "inactive",
      outcome: "completed",
      cursor: entries
        .filter((entry) => entry.type === "message" && entry.message.role === "assistant")
        .at(-1)!.id,
      text: "No earlier fixture seed"
    });
    expect((await show(`--since ${cursor}`)).items).toEqual([]);
    expect((await host.command(`show ${id} --since missing-cursor`)).notifyType).toBe("error");
    expect(JSON.stringify(seen)).not.toMatch(
      /DO_NOT_SHOW_THINKING|\.pi-subagents-fixture|disposable subagents workspace/
    );
    expect(await readFile(task.session_file, "utf8")).toBe(before);

    await host.reply("background-abort-tool");
    const aborting = detailsSchema.parse((await host.results()).at(-1)!.details).task_id!;
    await waitForCommand(directory, (command) => command.includes("sleep 600"));
    await host.command(`abort ${aborting}`);
    await expect
      .poll(async () => (await findTask(host, aborting))?.state, { timeout: STEP_TIMEOUT_MS })
      .toBe("inactive");
    const assistants = parseSessionEntries(
      await readFile((await findTask(host, aborting))!.session_file, "utf8")
    ).flatMap((entry) =>
      entry.type === "message" && entry.message.role === "assistant"
        ? [{ id: entry.id, message: entry.message }]
        : []
    );
    expect(assistants.map(({ message }) => [message.stopReason, message.content.length])).toEqual([
      ["toolUse", 2],
      ["aborted", 0]
    ]);
    expect(JSON.parse((await host.command(`show ${aborting} --last`)).message)).toEqual({
      task_id: aborting,
      state: "inactive",
      outcome: "cancelled",
      error: "Cancelled by user",
      cursor: assistants[0]!.id,
      text: "Fixture text before the tool"
    });
  });
});

test("finishes a task whose child session grows past the history read limit, and reports its history unavailable", async ({
  expect
}) => {
  await withFixture(async (directory, start) => {
    const host = await start();
    await host.prompt("delegate-remember");
    const id = detailsSchema.parse((await host.results())[0]!.details).task_id!;
    const file = (await taskList(host))[0]!.session_file;
    const last = (await readFile(file, "utf8")).trimEnd().split("\n").at(-1)!;
    const parentId = z.object({ id: z.string() }).parse(JSON.parse(last)).id;
    const padding = (data: string) =>
      `${JSON.stringify({ type: "custom", customType: "fixture-padding", data, id: "fixture-padding", parentId, timestamp: new Date().toISOString() })}\n`;
    const room =
      SESSION_MAX_BYTES -
      PADDED_PROMPT_BYTES / 4 -
      (await stat(file)).size -
      Buffer.byteLength(padding(""));
    await appendFile(file, padding("x".repeat(room)));
    expect((await stat(file)).size).toBeLessThanOrEqual(SESSION_MAX_BYTES);
    const unavailable = {
      notifyType: "error",
      message: JSON.stringify({ error: "Subagent session history is unavailable" })
    };

    const work = host.prompt(`padded-id ${id}`).catch((error: unknown) => error);
    await expect
      .poll(async () => (await stat(file)).size, { timeout: STEP_TIMEOUT_MS })
      .toBeGreaterThan(SESSION_MAX_BYTES);
    expect((await taskList(host))[0]!.state).toBe("active");
    expect(await host.command(`show ${id}`)).toMatchObject(unavailable);
    await release(directory, "run-release");
    expect(await work).toBeUndefined();
    const result = (await host.results()).at(-1)!;
    expect(contentText(result.content)).toContain("Padded fixture reply");
    expect(detailsSchema.parse(result.details).state).toBe("completed");
    expect(await host.command(`show ${id}`)).toMatchObject(unavailable);
  });
});
