import { contentText } from "@earendil-works/pi-ai";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { describe, test } from "vite-plus/test";

import { RUN_ENTRY } from "../src/constants.ts";
import { detailsSchema } from "../src/details.ts";
import { readRunFile } from "../src/history/sessions.ts";
import {
  activeTask,
  isRunEntry,
  LONG_GRACE_LIMIT,
  taskList,
  toolDetails,
  waitForCommand,
  waitForBash,
  withFixture
} from "./fixture.ts";
import { fixtureProcesses, remainingProcesses } from "./processes.ts";

const CLEANUP_ACTIONS = [
  "completed task",
  "turn abort",
  "user abort",
  "session change",
  "graceful exit",
  "queued turn abort"
] as const;

const STUBBORN_ACTIONS: ReadonlySet<(typeof CLEANUP_ACTIONS)[number]> = new Set([
  "turn abort",
  "user abort",
  "session change",
  "graceful exit"
]);

describe
  .skipIf(process.platform !== "linux")
  .concurrent("subagent stops and session changes", () => {
    test.for(CLEANUP_ACTIONS)("cleans up children on %s", async (action, { expect }) => {
      await withFixture(
        async (directory, start) => {
          const host = await start();
          const stubborn = STUBBORN_ACTIONS.has(action);
          let singleScenario = stubborn ? "delegate-stubborn" : "delegate-slow";
          if (action === "completed task") singleScenario = "delegate-shutdown-blocked";
          const scenario = action === "queued turn abort" ? "capacity" : singleScenario;
          const work = host.prompt(scenario).catch((error: unknown) => error);
          const child = await activeTask(host);
          if (stubborn) await waitForBash(host);

          if (action === "queued turn abort") {
            await host.wait(
              (record) =>
                record.type === "tool_execution_end" &&
                toolDetails(record.result)?.description === "Overflow capacity task"
            );
          }

          if (action === "turn abort") {
            await expect
              .poll(
                async () => {
                  const task = (await taskList(host))[0]!;

                  return (await readRunFile(task)).entries.some(
                    (entry) =>
                      entry.type === "message" &&
                      entry.message.role === "assistant" &&
                      entry.message.content.some(
                        (block) => block.type === "toolCall" && block.id === "fixture-sleep"
                      )
                  );
                },
                { timeout: STEP_TIMEOUT_MS }
              )
              .toBe(true);
          }

          const sessionFile = (await host.state()).sessionFile!;

          if (action === "completed task") {
            expect(await work).toBeUndefined();
            expect(detailsSchema.parse((await host.results()).at(-1)!.details).state).toBe(
              "failed"
            );
          } else if (action === "user abort") {
            const notification = await host.command(`abort ${child.task_id}`);
            expect(JSON.parse(notification.message)).toMatchObject({
              state: "inactive",
              outcome: "cancelled"
            });
          } else if (action === "session change") {
            await host.request({ type: "new_session" });
            expect(await taskList(host)).toEqual([]);
            const records = SessionManager.open(sessionFile).getEntries().filter(isRunEntry);
            expect(records.at(-1)).toMatchObject({
              customType: RUN_ENTRY,
              data: { task_id: child.task_id }
            });
          } else if (action === "graceful exit") {
            await host.stop();
          } else {
            await host.request({ type: "abort" });
          }

          await work;

          if (action === "graceful exit") expect(await remainingProcesses(directory)).toEqual([]);
          else {
            const tasks = await taskList(host);
            expect(tasks.every((task) => task.state === "inactive")).toBe(true);
            expect(await fixtureProcesses(directory)).toHaveLength(1);

            if (action === "queued turn abort") {
              expect(tasks).toHaveLength(1);
              const results = new Map(
                (await host.results()).map((result) => [
                  detailsSchema.parse(result.details).description,
                  result
                ])
              );

              for (const description of ["Second capacity task", "Third capacity task"]) {
                const result = results.get(description)!;
                expect(detailsSchema.parse(result.details).state).toBe("cancelled");
                expect(
                  host.records.some(
                    (record) =>
                      record.type === "tool_execution_update" &&
                      record.toolCallId === result.toolCallId &&
                      toolDetails(record.partialResult)?.state === "running"
                  )
                ).toBe(false);
              }
            }
          }
        },
        {
          settings: { "ext.pi-subagents": { maxConcurrent: 1, maxQueued: 2 } }
        }
      );
    });

    test("kills a process-group member that ignores SIGTERM after its child exits on SIGTERM", async ({
      expect
    }) => {
      await withFixture(
        async (directory, start) => {
          const host = await start();
          const work = host.prompt("delegate-group-survivor");
          await waitForCommand(directory, (command) => command === "sleep 600");
          await work;
          const text = contentText((await host.results()).at(-1)!.content);
          expect(text).toContain("signal SIGTERM");
          expect(text).not.toContain("force_stop failed");
          expect(await fixtureProcesses(directory)).toHaveLength(1);
        },
        { settings: { "ext.pi-subagents": { maxDepth: 1 } } }
      );
    });

    test.for(["tree", "fork", "switch"])(
      "isolates the replacement binding and immediately stops owned subtrees on %s",
      async (transition, { expect }) => {
        await withFixture(
          async (directory, start) => {
            const host = await start();
            await host.prompt("reply");
            const savedSession = (await host.state()).sessionFile!;
            await host.request({ type: "new_session" });
            await host.prompt("reply");
            const anchor = (await host.entries()).at(-1)!.id;
            const oldSession = (await host.state()).sessionId;
            await host.reply("background-slow");
            const background = (await taskList(host))[0]!;
            const work =
              transition === "tree"
                ? host.reply("background-nested-stubborn")
                : host.prompt("nested-stubborn").catch((error: unknown) => error);
            await waitForCommand(directory, (command) => command.includes("sleep 600"));

            expect(
              (await taskList(host)).find((task) => task.task_id === background.task_id)?.state
            ).toBe("active");

            if (transition === "tree") {
              const after = host.records.length;
              await host.request({ type: "abort" });
              await host.wait((record) => record.type === "agent_settled", after);
              expect(
                (await taskList(host))
                  .filter((task) => task.parent_task_id === null)
                  .map((task) => task.state)
              ).toEqual(["active", "active"]);
              expect(
                (await fixtureProcesses(directory)).some(({ command }) =>
                  command.includes("sleep 600")
                )
              ).toBe(true);
            }

            const navigation =
              transition === "switch"
                ? host.request({ type: "switch_session", sessionPath: savedSession })
                : host.request({
                    type: "prompt",
                    message: `/fixture-${transition === "tree" ? "tree" : "parent-fork"} ${anchor}`
                  });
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
            await work;
            expect(await taskList(host)).toEqual([]);
            expect((await host.state()).sessionId === oldSession).toBe(transition === "tree");
            const count = (await host.entries()).filter(isRunEntry).length;
            await host.prompt("reply");
            expect(await taskList(host)).toEqual([]);
            expect((await host.entries()).filter(isRunEntry)).toHaveLength(count);
          },
          {
            settings: {
              "ext.pi-subagents": { maxDepth: LONG_GRACE_LIMIT, maxConcurrent: LONG_GRACE_LIMIT }
            }
          }
        );
      }
    );
  });
