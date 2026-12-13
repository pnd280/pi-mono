import { randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { contentText } from "@earendil-works/pi-ai";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { describe, expect, test } from "vite-plus/test";
import { z } from "zod";

import { RUN_ENTRY } from "../src/constants.ts";
import { detailsSchema } from "../src/contract.ts";
import { runRecordSchema } from "../src/tasks/records.ts";
import { isRunEntry, taskList, withFixture } from "./fixture.ts";
import { LAUNCH_FLAG, ORIGIN_TEMPLATES, REJECTED_CALLS } from "./provider.ts";
import { type Supervisor } from "./supervisor.ts";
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

async function launchArgs(host: Supervisor): Promise<string[]> {
  const result = (await host.results()).at(-1)!;
  expect(detailsSchema.parse(result.details).state).toBe("completed");
  const argv = z
    .array(z.string())
    .parse(JSON.parse(/^\[.*\]$/m.exec(contentText(result.content))?.[0] ?? "null"));

  return argv.slice(2, argv.indexOf("--mode"));
}

describe.skipIf(process.platform !== "linux").concurrent("trust boundary", () => {
  test("passes launch_args before the extension's flags, rejects calls that would take its flags, reuses launch_args on resume, and skips a saved run with an invalid thinking level", async () => {
    await withFixture(async (_directory, start) => {
      const host = await start();
      const marker = [`--${LAUNCH_FLAG}`, "marker"];
      await host.prompt("delegate-launch-args");
      expect(await launchArgs(host)).toEqual(marker);
      await expectRejected(
        host,
        "delegate-rejected",
        REJECTED_CALLS.map(([, error]) => error)
      );
      const [task] = await taskList(host);
      await host.prompt(`argv-id ${task!.task_id}`);
      expect(await launchArgs(host)).toEqual(marker);

      const [, error] = REJECTED_CALLS.find(([{ arg }]) => arg === "--thinking")!;
      const latest = (await host.entries())
        .flatMap((entry) =>
          entry.type === "custom" && entry.customType === RUN_ENTRY
            ? [runRecordSchema.parse(entry.data)]
            : []
        )
        .at(-1)!;
      const { sessionId, sessionFile } = await host.state();
      await host.stop();
      const saved = SessionManager.open(sessionFile!);
      const refusedRun = randomUUID();
      saved.appendCustomEntry(RUN_ENTRY, {
        ...latest,
        run_id: refusedRun,
        previous_run_id: latest.run_id,
        launch_args: ["--thinking", "low"]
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
    });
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

  test("passes the approved trust flag to children", async () => {
    await withFixture(async (_directory, start) => {
      const host = await start({ trusted: true });
      await host.prompt("delegate-trust");
      const result = (await host.results()).at(-1)!;
      expect(detailsSchema.parse(result.details).state).toBe("completed");
      expect(contentText(result.content)).toContain(
        JSON.stringify({ approve: true, no_approve: false })
      );
    });
  });

  test("ignores untrusted project settings, passes the refused trust flag, and refuses a resume from another directory", async () => {
    await withFixture(
      async (directory, start) => {
        await Promise.all([
          writeFile(join(directory, "agent", "docs.md"), "GLOBAL_SUBAGENT_DOCS\n"),
          writeFile(join(directory, "work", ".pi", "docs.md"), "PROJECT_SUBAGENT_DOCS\n")
        ]);
        const host = await start({ trusted: false });
        await host.prompt("delegate-trust");
        const result = (await host.results()).at(-1)!;
        expect(detailsSchema.parse(result.details).state).toBe("completed");
        expect(contentText(result.content)).toContain(
          JSON.stringify({ approve: false, no_approve: true })
        );
        await host.prompt("report-docs");
        const description = await host.lastText();
        expect(description).toContain("GLOBAL_SUBAGENT_DOCS");
        expect(description).toContain("GLOBAL_TEMPLATE");
        expect(description).not.toContain("PROJECT_SUBAGENT_DOCS");
        expect(description).not.toContain("PROJECT_TEMPLATE");
        await expectRejected(host, "delegate-project-template", [
          "Unknown template project; the templates are global"
        ]);
        await host.prompt("report-job-tools");
        expect(await host.lastText()).toBe("job tools: false false");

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
      },
      {
        settings: {
          "ext.pi-subagents": {
            maxDepth: 2,
            docs: ["docs.md"],
            templates: [{ name: "global", description: "GLOBAL_TEMPLATE" }]
          }
        },
        projectSettings: {
          "ext.pi-subagents": {
            maxDepth: 0,
            docs: ["docs.md"],
            jobs: true,
            templates: [{ name: "project", description: "PROJECT_TEMPLATE" }]
          }
        }
      }
    );
  });

  test("keeps tools inactive that an earlier extension turned off at session start, although --tools activates them again on each registration", async () => {
    await withFixture(
      async (directory, start) => {
        await writeFile(join(directory, "agent", "subagent-docs.md"), "FIXTURE_SUBAGENT_DOCS\n");
        const host = await start({
          args: ["--tools", "read,subagent,subagent_abort,job,job_abort"]
        });
        await host.prompt("report-subagent-tools");
        expect(await host.lastText()).toBe("subagent tools: false false");
        await host.prompt("report-job-tools");
        expect(await host.lastText()).toBe("job tools: false false");
      },
      {
        settings: { "ext.pi-subagents": { jobs: true, maxDepth: 2, docs: ["subagent-docs.md"] } },
        earlierExtensions: [fileURLToPath(new URL("./deny-tools.ts", import.meta.url))]
      }
    );
  });
});
