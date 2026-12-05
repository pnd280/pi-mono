import { existsSync } from "node:fs";
import { appendFile, readFile, stat, writeFile } from "node:fs/promises";

import { contentText } from "@earendil-works/pi-ai";
import { parseSessionEntries } from "@earendil-works/pi-coding-agent";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { test as caseTest } from "vite-plus/test";
import { z } from "zod";

import { END_ENTRY, SESSION_MAX_BYTES } from "../src/constants.ts";
import { detailsSchema } from "../src/details.ts";
import { isResult, release, taskList, withFixture } from "./fixture.ts";
import { fixtureProcesses } from "./processes.ts";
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
    let pageCursor = parseSessionEntries(await readFile(file, "utf8")).find(
      (entry) => entry.type !== "session"
    )!.id;
    const pages = [];
    let more: boolean | undefined = true;

    for (let index = 0; more && index < 10; index++) {
      const page = await show(`--since ${pageCursor} --limit 1`);
      expect(page.items).toHaveLength(1);
      expect(page.cursor).not.toBeNull();
      expect(page.cursor).not.toBe(pageCursor);
      pages.push(...page.items);
      pageCursor = page.cursor!;
      more = page.more;
    }

    expect(more).toBe(false);
    expect(pages).toEqual(completed.items);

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
    const first = entries[0]!;
    let cursor = first.id;
    const seen = [];

    for (let index = 0; index < 10; index++) {
      const page = await show(`--since ${cursor} --limit 1`);
      expect(page.items.length).toBeLessThanOrEqual(1);
      seen.push(...page.items);
      cursor = page.cursor!;
      if (!page.more) break;
    }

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
    await expect
      .poll(async () => (await fixtureProcesses(directory)).map(({ command }) => command), {
        timeout: STEP_TIMEOUT_MS
      })
      .toContainEqual(expect.stringContaining("sleep 600"));
    await host.command(`abort ${aborting}`);
    const abortedTask = async () =>
      (await taskList(host)).find((item) => item.task_id === aborting)!;
    await expect
      .poll(async () => (await abortedTask()).state, { timeout: STEP_TIMEOUT_MS })
      .toBe("inactive");
    const assistants = parseSessionEntries(
      await readFile((await abortedTask()).session_file, "utf8")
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
