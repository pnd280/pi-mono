import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout } from "node:timers/promises";

import { contentText } from "@earendil-works/pi-ai";
import {
  parseSessionEntries,
  type RpcExtensionUIRequest,
  SessionManager
} from "@earendil-works/pi-coding-agent";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { parseTaskEnvelope } from "@pi-mono/utils/task-envelope";
import { describe, expect, test } from "vite-plus/test";
import { z } from "zod";

import {
  END_ENTRY,
  MARKER_ENTRY,
  RECORD_MAX_BYTES,
  RUN_ENTRY,
  RUN_USAGE_KIND,
  TASK_ID_ENV
} from "../src/constants.ts";
import { detailsSchema } from "../src/details.ts";
import { readRunFile } from "../src/history/sessions.ts";
import { endRecordSchema, runRecordSchema } from "../src/tasks/records.ts";
import {
  activeTask,
  expectNoToolUsage,
  findTask,
  isRunEntry,
  LONG_GRACE_LIMIT,
  runUsages,
  taskList,
  waitForCommand,
  waitForBash,
  waitForFile,
  withFixture
} from "./fixture.ts";
import { fixtureProcesses, remainingProcesses } from "./processes.ts";
import {
  FIXTURE_TEMPLATE,
  FIXTURE_TEMPLATES,
  LATE_DIALOG_ANSWERS,
  LAUNCH_FLAG,
  ORIGIN_TEMPLATES,
  REJECTED_LAUNCH_ARGS,
  REJECTED_TEMPLATE_CALLS,
  TEMPLATE_FILE,
  TEMPLATE_PROMPTS
} from "./provider.ts";
import { dialog, type Supervisor } from "./supervisor.ts";
import { createFixtureDirectory } from "./workspace.ts";

async function expectRejected(host: Supervisor, scenario: string, errors: readonly unknown[]) {
  const runs = (await host.entries()).filter(isRunEntry);
  await host.prompt(scenario);
  expect(
    (await host.results())
      .slice(-errors.length)
      .map((result) => [result.isError, contentText(result.content)])
  ).toEqual(errors.map((error) => [true, error]));
  expect((await host.entries()).filter(isRunEntry)).toEqual(runs);
}

function childArgv(text: string): string[] {
  return z.array(z.string()).parse(JSON.parse(/^\[.*\]$/m.exec(text)?.[0] ?? "null"));
}

describe.skipIf(process.platform !== "linux").concurrent("foreground subagents", () => {
  test("returns the child's text and state, including provider and launch failures", async () => {
    await withFixture(async (_directory, start) => {
      const host = await start();

      for (const [scenario, state, text] of [
        ["delegate-reply", "completed", "Fixture reply"],
        ["delegate-command", "completed", "Fixture reply"],
        ["delegate-error", "failed", "Fixture provider error"],
        ["delegate-cancelled", "cancelled", "Fixture child cancelled"],
        ["delegate-launch-error", "failed", undefined]
      ] as const) {
        await host.prompt(scenario);
        const result = (await host.results()).at(-1)!;
        expect(detailsSchema.parse(result.details).state).toBe(state);
        if (text) expect(contentText(result.content)).toContain(text);
        expect(result.isError).toBe(state !== "completed");
      }

      expect((await taskList(host)).map((task) => task.outcome)).toEqual([
        "completed",
        "completed",
        "failed",
        "cancelled"
      ]);

      const id = detailsSchema.parse((await host.results())[0]!.details).task_id!;
      const task = async () => (await taskList(host)).find((item) => item.task_id === id)!;
      const assistants = async () =>
        (await readRunFile(await task())).entries.filter(
          (entry) => entry.type === "message" && entry.message.role === "assistant"
        ).length;
      const { session_id, session_file } = await task();
      const replies = await assistants();
      await host.prompt(`command-id ${id}`);
      const resumed = (await host.results()).at(-1)!;
      expect(detailsSchema.parse(resumed.details)).toMatchObject({
        task_id: id,
        state: "completed"
      });
      expect(parseTaskEnvelope(contentText(resumed.content), { id, state: "completed" })).toBe("");
      expect(await task()).toMatchObject({ session_id, session_file });
      expect(await assistants()).toBe(replies);

      await host.prompt(`length-id ${id}`);
      const cut = (await host.results()).at(-1)!;
      expect(detailsSchema.parse(cut.details)).toMatchObject({ task_id: id, state: "failed" });
      expect(cut.isError).toBe(true);
      expect(contentText(cut.content)).not.toContain("Fixture reply");
      expect(await assistants()).toBe(replies + 1);
    });
  });

  test("resumes stopped tasks in their child file from the selected ancestry with stable IDs", async () => {
    await withFixture(
      async (directory, start) => {
        const host = await start();
        await host.prompt("delegate-remember");
        const original = (await taskList(host))[0]!;
        const records = (await host.entries()).filter(isRunEntry);
        const empty = records[0]!.id;
        const saved = records.at(-1)!.id;
        await host.prompt(`extend-id ${original.task_id}`);
        expect((await taskList(host)).length).toBeGreaterThan(1);
        const laterBytes = await readFile(original.session_file, "utf8");
        await host.request({ type: "prompt", message: `/fixture-tree ${saved}` });
        expect(await taskList(host)).toEqual([original]);
        await host.prompt(`history-id ${original.task_id}`);
        const resumedText = contentText((await host.results()).at(-1)!.content);
        expect(resumedText).toContain("remember");
        expect(resumedText).not.toContain("nested-background");
        expect(await taskList(host)).toMatchObject([
          {
            task_id: original.task_id,
            session_id: original.session_id,
            session_file: original.session_file
          }
        ]);
        expect((await readFile(original.session_file, "utf8")).startsWith(laterBytes)).toBe(true);

        const leaf = (await host.entries()).at(-1)!.id;
        await host.request({ type: "prompt", message: `/fixture-parent-fork ${leaf}` });
        expect(await taskList(host)).toHaveLength(1);
        expect(await fixtureProcesses(directory)).toHaveLength(1);
        await host.request({ type: "prompt", message: `/fixture-tree ${empty}` });
        expect(await taskList(host)).toMatchObject([
          { task_id: original.task_id, state: "inactive", outcome: "cancelled" }
        ]);
        expect(await fixtureProcesses(directory)).toHaveLength(1);
        await host.prompt(`history-id ${original.task_id}`);
        const cancelledText = contentText((await host.results()).at(-1)!.content);
        expect(cancelledText).toContain("remember");
        expect(cancelledText).not.toContain("nested-background");
        expect(cancelledText.split("history-context")).toHaveLength(2);
        expect(await taskList(host)).toHaveLength(1);

        const after = host.records.length;
        const work = host.prompt("delegate-stubborn").catch((error: unknown) => error);
        const interrupted = await activeTask(host, after);
        await waitForBash(host);
        await waitForCommand(directory, (command) => command === "sleep 600");
        const effect = await stat(`${directory}/work/interrupted-effect`);
        const runEntry = (await host.entries()).find(
          (entry) =>
            entry.type === "custom" &&
            entry.customType === RUN_ENTRY &&
            runRecordSchema.parse(entry.data).run_id === interrupted.run_id
        )!;
        await host.request({ type: "prompt", message: `/fixture-parent-fork ${runEntry.id}` });
        expect(await findTask(host, interrupted.task_id)).toMatchObject({
          state: "inactive",
          outcome: "cancelled"
        });
        await work;
        const warningStart = host.records.length;
        await host.prompt(`history-id ${interrupted.task_id}`);
        expect(
          host.records
            .slice(warningStart)
            .some(
              (event) =>
                event.type === "extension_ui_request" &&
                event.method === "notify" &&
                event.notifyType === "warning"
            )
        ).toBe(true);
        expect((await stat(`${directory}/work/interrupted-effect`)).mtimeMs).toBe(effect.mtimeMs);
        expect(await fixtureProcesses(directory)).toHaveLength(1);

        await host.prompt("delegate-long-label");
        const labelled = detailsSchema.parse((await host.results()).at(-1)!.details).task_id!;
        const labelledRun = (await host.entries())
          .flatMap((entry) =>
            entry.type === "custom" && entry.customType === RUN_ENTRY ? [entry] : []
          )
          .at(-1)!;
        expect(Buffer.byteLength(JSON.stringify(labelledRun.data))).toBeLessThanOrEqual(
          RECORD_MAX_BYTES
        );
        const live = (await findTask(host, labelled))!;
        await host.request({
          type: "prompt",
          message: `/fixture-parent-fork ${(await host.entries()).at(-1)!.id}`
        });
        const identity = {
          task_id: labelled,
          session_id: live.session_id,
          session_file: live.session_file
        };
        expect(await findTask(host, labelled)).toMatchObject(identity);
        await host.prompt(`history-id ${labelled}`);
        expect(detailsSchema.parse((await host.results()).at(-1)!.details).state).toBe("completed");
        expect(await findTask(host, labelled)).toMatchObject(identity);

        const stored = host.records.flatMap((event) =>
          event.type === "entry_appended" &&
          event.entry.type === "custom" &&
          event.entry.customType.startsWith("pi-subagents.")
            ? [event.entry]
            : []
        );
        const runs = stored.flatMap((entry) =>
          entry.customType === RUN_ENTRY ? [runRecordSchema.parse(entry.data).run_id] : []
        );
        const ends = stored.flatMap((entry) =>
          entry.customType === END_ENTRY ? [endRecordSchema.parse(entry.data).run_id] : []
        );
        expect(stored).toHaveLength(runs.length + ends.length);
        expect(runs).toHaveLength(
          host.records.filter(
            (event) => event.type === "tool_execution_start" && event.toolName === "subagent"
          ).length
        );
        expect(new Set(runs).size).toBe(runs.length);
        expect(new Set(ends).size).toBe(ends.length);
        expect(ends.every((run) => runs.includes(run))).toBe(true);
        for (const entry of stored)
          if (entry.id !== labelledRun.id)
            expect(Buffer.byteLength(JSON.stringify(entry.data))).toBeLessThan(2048);
      },
      { settings: { "ext.pi-subagents": { maxDepth: 3, maxConcurrent: 6 } } }
    );
  });

  test("resumes with the selection that the task's latest run on the selected ancestry requested", async () => {
    await withFixture(async (_directory, start) => {
      const host = await start();

      const selection = async (scenario: string) => {
        await host.prompt(scenario);

        return /Selection: (\S+)/.exec(contentText((await host.results()).at(-1)!.content))?.[1];
      };

      expect(await selection("delegate-reasoning")).toBe("subagents-fixture/reasoning:high");
      const taskId = (await taskList(host))[0]!.task_id;
      const launched = (await host.entries()).at(-1)!.id;
      expect(await selection(`selection-id ${taskId} model=scripted thinking=low`)).toBe(
        "subagents-fixture/scripted:off"
      );
      expect(await selection(`selection-id ${taskId} model=reasoning`)).toBe(
        "subagents-fixture/reasoning:low"
      );
      await host.request({ type: "prompt", message: `/fixture-tree ${launched}` });
      expect(await selection(`selection-id ${taskId}`)).toBe("subagents-fixture/reasoning:high");
    });
  });

  test("passes launch_args and template values before the extension's flags, rejects owned and trust flags, `--`, a last value flag, and invalid template calls, reuses launch_args on resume, and applies a template on resume", async () => {
    await withFixture(
      async (directory, start) => {
        const templateFile = join(directory, "agent", TEMPLATE_FILE);
        const prompts = TEMPLATE_PROMPTS.map((name) => join(dirname(templateFile), name));
        await mkdir(dirname(templateFile));
        await Promise.all([
          writeFile(templateFile, JSON.stringify(FIXTURE_TEMPLATE)),
          ...prompts.map((path) => writeFile(path, `Fixture prompt ${path}\n`))
        ]);
        const host = await start();

        const launches = async (count: number) => {
          const descriptions = new Map(
            (await host.entries()).flatMap((entry) =>
              entry.type === "message" && entry.message.role === "assistant"
                ? entry.message.content.flatMap((part) =>
                    part.type === "toolCall"
                      ? [[part.id, z.string().parse(part.arguments.description)] as const]
                      : []
                  )
                : []
            )
          );

          return Object.fromEntries(
            (await host.results()).slice(-count).map((result) => {
              const details = detailsSchema.parse(result.details);
              expect(details.state).toBe("completed");
              const text = contentText(result.content);
              const argv = childArgv(text);
              const mode = argv.indexOf("--mode");

              return [
                descriptions.get(result.toolCallId) ?? `Missing call ${result.toolCallId}`,
                {
                  selection: /Selection: (\S+)/.exec(text)?.[1],
                  args: argv.slice(2, mode),
                  thinking: argv[argv.indexOf("--thinking", mode) + 1]
                }
              ];
            })
          );
        };

        const launchArgs = { args: [`--${LAUNCH_FLAG}`, "marker"] };
        await host.prompt("delegate-launch-args");
        expect(await launches(1)).toMatchObject({ "Fixture argv task": launchArgs });
        await expectRejected(
          host,
          "delegate-owned-arg",
          REJECTED_LAUNCH_ARGS.map(([, error]) => error)
        );
        const tasks = await taskList(host);
        expect(tasks).toHaveLength(1);
        await host.prompt(`argv-id ${tasks[0]!.task_id}`);
        expect(await launches(1)).toMatchObject({ "Resume argv task": launchArgs });

        await host.prompt("delegate-template");
        const templateArgs = [
          "--tools",
          "read",
          ...prompts.flatMap((path) => ["--append-system-prompt", path])
        ];
        expect(await launches(3)).toEqual({
          "Template defaults": {
            selection: "subagents-fixture/reasoning:high",
            args: [`--${LAUNCH_FLAG}`, "marker", ...templateArgs],
            thinking: "high"
          },
          "Template call thinking": {
            selection: "subagents-fixture/reasoning:low",
            args: templateArgs,
            thinking: "low"
          },
          "Template call model": {
            selection: "subagents-fixture/scripted:off",
            args: templateArgs,
            thinking: "high"
          }
        });

        await host.prompt(`template-resume ${tasks[0]!.task_id}`);
        expect(await launches(1)).toEqual({
          "Template resume": {
            selection: "subagents-fixture/reasoning:high",
            args: templateArgs,
            thinking: "high"
          }
        });
        await expectRejected(
          host,
          "template-rejected",
          REJECTED_TEMPLATE_CALLS.map(([, error]) => error)
        );
        expect(await taskList(host)).toHaveLength(4);

        const [flag, error] = REJECTED_LAUNCH_ARGS.find(([arg]) => arg === "--thinking")!;
        const latest = (await host.entries())
          .flatMap((entry) =>
            entry.type === "custom" && entry.customType === RUN_ENTRY
              ? [runRecordSchema.parse(entry.data)]
              : []
          )
          .filter((run) => run.task_id === tasks[0]!.task_id)
          .at(-1)!;
        const { sessionId, sessionFile } = await host.state();
        await host.stop();
        const saved = SessionManager.open(sessionFile!);
        const refusedRun = randomUUID();
        saved.appendCustomEntry(RUN_ENTRY, {
          ...latest,
          run_id: refusedRun,
          previous_run_id: latest.run_id,
          launch_args: [flag, "low"]
        });
        saved.appendCustomEntry(RUN_ENTRY, {
          ...latest,
          run_id: randomUUID(),
          previous_run_id: refusedRun,
          thinking: "--agent-dir"
        });
        const restored = await start({ sessionId });
        const child = await readFile(latest.session_file);
        await expectRejected(restored, `argv-id ${latest.task_id}`, [error]);
        expect(await readFile(latest.session_file)).toEqual(child);
      },
      { settings: { "ext.pi-subagents": { templates: FIXTURE_TEMPLATES } } }
    );
  });

  test("resolves a global template's path launch arguments from its file, not the untrusted project, and leaves out a template with a system prompt flag", async () => {
    const sources = [
      {
        args: ["--agent-dir", "agent-origin"],
        path: "agent-origin/extensions/origin.ts",
        kind: "AGENT"
      },
      { args: ["-e", "./origin.ts"], path: "origin.ts", kind: "EXTENSION" },
      { args: ["-e", "github:owner/repo"], path: "github:owner/repo/index.ts", kind: "PACKAGE" },
      { args: ["--skill", "npm:origin"], path: "npm:origin/SKILL.md", kind: "SKILL" }
    ];
    const promptFlags = ["--system-prompt", "--append-system-prompt"];

    await withFixture(
      async (directory, start) => {
        const scopes = {
          TEMPLATE: join(directory, "agent", "templates"),
          PROJECT: join(directory, "work")
        };
        const writes = Object.entries(scopes).flatMap(([scope, base]) =>
          sources.map(async ({ path, kind }) => {
            const origin = `ORIGIN_${scope}_${kind}`;
            await mkdir(dirname(join(base, path)), { recursive: true });
            await writeFile(
              join(base, path),
              kind === "SKILL"
                ? `---\nname: origin-${scope.toLowerCase()}\ndescription: ${origin}\n---\n`
                : `export default (pi) => pi.on("before_agent_start", (event) => ({ systemPrompt: event.systemPrompt + "\\n${origin}" }));\n`
            );
          })
        );
        await Promise.all(writes);
        await Promise.all([
          ...Object.values(scopes).map((base) =>
            copyFile(
              join(directory, "agent", "settings.json"),
              join(base, "agent-origin", "settings.json")
            )
          ),
          writeFile(
            join(scopes.TEMPLATE, "origin.json"),
            JSON.stringify({
              name: ORIGIN_TEMPLATES[0],
              description: "Template with path launch arguments",
              launchArgs: sources.flatMap(({ args }) => args)
            })
          ),
          writeFile(join(scopes.PROJECT, "README.md"), "ORIGIN_PROJECT_PROMPT\n")
        ]);
        const host = await start({ trusted: false });

        await host.prompt("delegate-origins");
        const [origin, ...rejected] = (await host.results()).slice(-ORIGIN_TEMPLATES.length);
        expect(detailsSchema.parse(origin!.details).state).toBe("completed");
        expect(/^Origins: .*$/m.exec(contentText(origin!.content))?.[0]).toBe(
          `Origins: ${sources.map(({ kind }) => `ORIGIN_TEMPLATE_${kind}`).join(" ")}`
        );
        expect(rejected.map((result) => [result.isError, contentText(result.content)])).toEqual(
          ORIGIN_TEMPLATES.slice(1).map((name) => [
            true,
            expect.stringContaining(`Unknown template ${name}`) as unknown
          ])
        );
        expect(await taskList(host)).toHaveLength(1);
      },
      {
        settings: {
          "ext.pi-subagents": {
            templates: [
              "templates/origin.json",
              ...promptFlags.map((flag, index) => ({
                name: ORIGIN_TEMPLATES[index + 1],
                description: "Template with a system prompt flag",
                launchArgs: [flag, "README.md"]
              }))
            ]
          }
        }
      }
    );
  });

  test.each([false, true])(
    "uses only trusted project settings for limits and docs, passes the chosen trust flag, and refuses a resume from another directory (%s)",
    async (trusted) => {
      await withFixture(
        async (directory, start) => {
          await Promise.all([
            writeFile(join(directory, "agent", "docs.md"), "GLOBAL_SUBAGENT_DOCS\n"),
            writeFile(join(directory, "work", ".pi", "docs.md"), "PROJECT_SUBAGENT_DOCS\n")
          ]);
          const host = await start({ trusted });
          await host.prompt("delegate-trust");
          const result = (await host.results()).at(-1)!;
          expect(detailsSchema.parse(result.details).state).toBe("completed");
          expect(contentText(result.content)).toContain(
            JSON.stringify({ approve: trusted, no_approve: !trusted })
          );
          await host.prompt("report-docs");
          const description = (await host.entries())
            .flatMap((entry) =>
              entry.type === "message" && entry.message.role === "assistant"
                ? [contentText(entry.message.content)]
                : []
            )
            .at(-1);
          expect(description).toContain(trusted ? "PROJECT_SUBAGENT_DOCS" : "GLOBAL_SUBAGENT_DOCS");
          expect(description).not.toContain(
            trusted ? "GLOBAL_SUBAGENT_DOCS" : "PROJECT_SUBAGENT_DOCS"
          );
          expect(description).toContain("GLOBAL_TEMPLATE");
          expect(description?.includes("PROJECT_TEMPLATE")).toBe(trusted);

          if (!trusted) {
            await expectRejected(host, "delegate-project-template", [
              "Unknown template project; the templates are global"
            ]);

            const task = (await taskList(host))[0]!;
            const other = await createFixtureDirectory(directory, "other");
            const fork = await start({ fork: (await host.state()).sessionFile!, cwd: other });
            const child = await readFile(task.session_file);
            await expectRejected(fork, `resume-id ${task.task_id}`, [
              expect.stringContaining(
                `Task ${task.task_id} belongs to ${await realpath(join(directory, "work"))}, not ${await realpath(other)}; resume it from a supervisor in that directory`
              )
            ]);
            expect(await readFile(task.session_file)).toEqual(child);
          }

          await host.prompt("report-job-tools");
          expect(await host.lastText()).toBe(`job tools: ${trusted} ${trusted}`);
        },
        {
          settings: {
            "ext.pi-subagents": {
              maxDepth: trusted ? 0 : 2,
              docs: ["docs.md"],
              templates: [{ name: "global", description: "GLOBAL_TEMPLATE" }]
            }
          },
          projectSettings: {
            "ext.pi-subagents": {
              maxDepth: trusted ? 2 : 0,
              docs: ["docs.md"],
              jobs: true,
              templates: [{ name: "project", description: "PROJECT_TEMPLATE" }]
            }
          }
        }
      );
    }
  );

  test("recovers task ownership and context across restart, and counts each call's usage once", async () => {
    await withFixture(async (directory, start) => {
      const host = await start();
      await host.prompt("delegate-remember");
      const first = (await host.results()).at(-1)!;
      const { task_id: taskId, model } = detailsSchema.parse(first.details);
      const firstEntries = await host.entries();
      expectNoToolUsage(firstEntries);
      const usage = firstEntries.filter((entry) => entry.type === "usage");
      expect(usage).toMatchObject([
        {
          kind: RUN_USAGE_KIND,
          usage: { input: 10, output: 5, totalTokens: 15, cost: { total: 0.001 } }
        }
      ]);
      expect(usage[0]?.type === "usage" ? `${usage[0].provider}/${usage[0].model}` : "").toBe(
        model
      );
      expect((await host.stats()).tokens.total).toBe(45);
      const saved = (await findTask(host, taskId!))!;
      const { sessionId } = await host.state();
      const after = host.records.length;
      const work = host.prompt("delegate-slow").catch((error: unknown) => error);
      const stale = await activeTask(host, after);
      host.connection.process.kill("SIGKILL");
      await host.connection.closed;
      await work;
      expect(await remainingProcesses(directory)).toEqual([]);

      const resumed = await start({ sessionId });
      expect(await taskList(resumed)).toContainEqual(
        expect.objectContaining({
          task_id: stale.task_id,
          state: "inactive",
          outcome: "cancelled"
        })
      );
      const before = await resumed.stats();
      await resumed.prompt(`resume-id ${taskId}`);
      const last = (await resumed.results()).at(-1)!;
      expect(contentText(last.content)).toContain("Remembered fixture seed");
      const resumedEntries = await resumed.entries();
      expectNoToolUsage(resumedEntries);
      expect(runUsages(resumedEntries).at(-1)).toMatchObject({ kind: RUN_USAGE_KIND, tokens: 15 });
      expect((await resumed.stats()).tokens.total - before.tokens.total).toBe(45);
      const total = { input: 20, output: 10, cache_read: 0, cache_write: 0, cost: 0.002 };
      expect(await findTask(resumed, taskId!)).toMatchObject({
        session_file: saved.session_file,
        usage: total
      });
      await resumed.stop();
      const restored = await start({ sessionId });
      expect((await findTask(restored, taskId!))?.usage).toEqual(total);
    });
  });

  test("rejects resume and abort for tasks owned by another supervisor", async () => {
    await withFixture(async (_directory, start) => {
      const owner = await start();
      await owner.prompt("delegate-remember");
      const child = (await taskList(owner))[0]!;
      const before = await readFile(child.session_file, "utf8");
      const other = await start();
      await other.prompt(`resume-id ${child.task_id}`);
      const result = (await other.results()).at(-1)!;
      expect(result.isError).toBe(true);
      expect(contentText(result.content)).toContain("Task does not belong to this session");
      const notice = await other.command(`abort ${child.task_id}`);
      expect(notice.notifyType).toBe("error");
      expect(JSON.parse(notice.message)).toEqual({
        error: "Task does not belong to this session"
      });
      expect(await taskList(other)).toEqual([]);
      expect(await readFile(child.session_file, "utf8")).toBe(before);
    });
  });

  test("lets one process at a time write a task's child file, also after its supervisor is killed", async ({
    expect
  }) => {
    await withFixture(async (directory, start) => {
      const first = await start();
      await first.prompt("delegate-remember");
      const task = (await taskList(first))[0]!;
      const second = await start({ fork: (await first.state()).sessionFile! });
      const runs = async () =>
        parseSessionEntries(await readFile(task.session_file, "utf8")).filter(
          (entry) => entry.type === "custom" && entry.customType === MARKER_ENTRY
        ).length;
      const others = async () =>
        (await fixtureProcesses(directory)).filter(
          ({ pid }) => pid !== second.connection.process.pid
        );

      const rejected = async () => {
        const held = await readFile(task.session_file);
        await second.prompt(`history-id ${task.task_id}`);
        const result = (await second.results()).at(-1)!;
        expect(result.isError).toBe(true);
        expect(contentText(result.content)).toContain("Task is running in another process");
        expect(await readFile(task.session_file)).toEqual(held);
      };

      const work = first.prompt(`stubborn-id ${task.task_id}`).catch((error: unknown) => error);
      await waitForCommand(directory, (command) => command.includes("sleep 600"));
      await rejected();

      first.connection.process.kill("SIGKILL");
      await first.connection.closed;
      await work;
      await waitForFile(join(directory, "work", "shutdown-ready"));
      await rejected();

      for (const { pid } of await others()) process.kill(pid, "SIGKILL");

      await expect.poll(others, { timeout: STEP_TIMEOUT_MS }).toEqual([]);
      await second.prompt(`history-id ${task.task_id}`);
      expect(detailsSchema.parse((await second.results()).at(-1)!.details).state).toBe("completed");
      expect(await runs()).toBe(3);
      expect(
        (await readdir(dirname(task.session_file))).filter((name) => name.endsWith(".lease"))
      ).toEqual([]);
    });
  });

  test("forwards child dialogs and delivers their answers", async () => {
    await withFixture(async (_directory, start) => {
      const host = await start();
      const editor = (answer: (shown: string) => string) => (request: RpcExtensionUIRequest) =>
        request.method === "editor" ? answer(request.prefill!) : "";
      const dialogs: ReadonlyArray<{
        scenario: string;
        method: RpcExtensionUIRequest["method"];
        answer: (request: RpcExtensionUIRequest) => boolean | string;
        result: string | ((submitted: boolean | string) => string);
      }> = [
        {
          scenario: "delegate-selection",
          method: "select",
          answer: (request) => (request.method === "select" ? request.options[1]! : ""),
          result: "Selected second option"
        },
        {
          scenario: "delegate-editor",
          method: "editor",
          answer: editor((shown) => shown),
          result: "Editor prefill kept"
        },
        {
          scenario: "delegate-editor",
          method: "editor",
          answer: editor((shown) => shown.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").trim()),
          result: "Editor prefill kept"
        },
        {
          scenario: "delegate-editor",
          method: "editor",
          answer: editor((shown) => ` ${shown}`),
          result: (submitted) =>
            `Editor answer ${createHash("sha256").update(String(submitted)).digest("hex")}`
        }
      ];

      for (const { scenario, method, answer, result } of dialogs) {
        const after = host.records.length;
        const work = host.prompt(scenario);
        const request = await host.wait(dialog(method), after);
        const value = answer(request);
        await host.connection.respond(
          typeof value === "boolean"
            ? { type: "extension_ui_response", id: request.id, confirmed: value }
            : { type: "extension_ui_response", id: request.id, value }
        );
        await work;
        const expected = typeof result === "string" ? result : result(value);
        expect(contentText((await host.results()).at(-1)!.content), expected).toContain(expected);
      }
    });
  });

  test("cancels the open dialogs of a cancelled run, also against a late answer", async () => {
    await withFixture(
      async (directory, start) => {
        const host = await start();
        const answer = (file: string) => readFile(join(directory, "work", file), "utf8");
        const after = host.records.length;
        const work = host.prompt("delegate-late-dialogs");
        const open = (method: RpcExtensionUIRequest["method"]) => host.wait(dialog(method), after);
        await open("select");
        const editor = await open("editor");
        const aborted = host.command(`abort ${(await taskList(host))[0]!.task_id}`);

        await expect
          .poll(() => answer(LATE_DIALOG_ANSWERS.select).catch(() => undefined), {
            timeout: STEP_TIMEOUT_MS
          })
          .toBe("cancelled");
        await host.connection.respond({
          type: "extension_ui_response",
          id: editor.id,
          value: "Late edit"
        });

        expect(JSON.parse((await aborted).message)).toMatchObject({
          state: "inactive",
          outcome: "cancelled"
        });
        await work;
        expect(await answer(LATE_DIALOG_ANSWERS.editor)).toBe("cancelled");
      },
      {
        settings: {
          "ext.pi-subagents": { maxDepth: LONG_GRACE_LIMIT, maxConcurrent: LONG_GRACE_LIMIT }
        }
      }
    );
  });

  test("respects capacity, admits queued launches FIFO, and rejects a full queue", async ({
    expect
  }) => {
    await withFixture(
      async (directory, start) => {
        const host = await start();
        const children = async () =>
          (await fixtureProcesses(directory)).filter(
            ({ pid }) => pid !== host.connection.process.pid
          );
        const sampling = new AbortController();
        let most = 0;
        const sampler = (async () => {
          while (!sampling.signal.aborted) {
            most = Math.max(most, (await children()).length);
            await setTimeout(10);
          }
        })();

        const nextChild = async (seen: ReadonlySet<number>) => {
          for (let poll = 0; poll < STEP_TIMEOUT_MS / 25; poll++) {
            await setTimeout(25);

            for (const { pid } of await children()) {
              if (seen.has(pid)) continue;
              const environ = await readFile(`/proc/${pid}/environ`, "utf8").catch(() => "");
              const taskId = environ
                .split("\0")
                .find((variable) => variable.startsWith(`${TASK_ID_ENV}=`))
                ?.slice(TASK_ID_ENV.length + 1);
              if (taskId === undefined) continue;
              const task = await findTask(host, taskId);
              if (task) return { pid, description: task.description };
            }
          }

          throw new Error("No queued child started");
        };

        const order = ["First capacity task", "Second capacity task", "Third capacity task"];
        const work = host.prompt("capacity-held").catch((error: unknown) => error);
        const started: string[] = [];
        const seen = new Set<number>();

        try {
          while (started.length < order.length) {
            const child = await nextChild(seen);
            seen.add(child.pid);
            expect((await children()).map(({ pid }) => pid)).toEqual([child.pid]);
            started.push(child.description);
            const release = `capacity-release-${order.indexOf(child.description) + 1}`;
            await writeFile(join(directory, "work", release), "");
          }

          expect(await work).toBeUndefined();
        } finally {
          sampling.abort();
          await sampler;
        }

        expect(started).toEqual(order);
        expect(most).toBe(1);
        const overflow = (await host.results()).find(
          (result) =>
            detailsSchema.safeParse(result.details).data?.description === "Overflow capacity task"
        )!;
        expect(contentText(overflow.content)).toContain("launch queue is full (");
        expect(overflow.isError).toBe(true);
      },
      { settings: { "ext.pi-subagents": { maxConcurrent: 1, maxQueued: 2 } } }
    );
  });
});
