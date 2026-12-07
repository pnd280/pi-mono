import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { contentText } from "@earendil-works/pi-ai";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { describe, expect, test, vi } from "vite-plus/test";
import { z } from "zod";

import type { RpcRecord } from "../src/child/rpc-records.ts";
import { JOB_END_ENTRY, JOB_RESULT_MESSAGE, TASKS_MESSAGE } from "../src/constants.ts";
import { detailsSchema, jobDetailsSchema } from "../src/details.ts";
import { isJobEnd, isMessage, release, replies, withFixture, withPrint } from "./fixture.ts";
import { groupAlive } from "./processes.ts";
import type { Supervisor } from "./supervisor.ts";

const JOBS = { "ext.pi-subagents": { jobs: true } };

function withJobs(
  body: Parameters<typeof withFixture>[0],
  options: Parameters<typeof withFixture>[1] = {}
): Promise<void> {
  return withFixture(body, { settings: JOBS, ...options });
}

const jobItemSchema = z.object({
  job_id: z.string(),
  state: z.enum(["active", "inactive"]),
  outcome: z.string().nullable(),
  exit_code: z.number().nullable()
});

async function jobList(host: Supervisor) {
  return z
    .object({ jobs: z.array(jobItemSchema) })
    .parse(JSON.parse((await host.command("jobs")).message)).jobs;
}

async function startedJob(host: Supervisor) {
  return jobDetailsSchema.parse((await host.results("job")).at(-1)?.details);
}

const isJobResult = isMessage(JOB_RESULT_MESSAGE);

function isToolResult(tool: string): (record: RpcRecord) => boolean {
  return (record) =>
    record.type === "message_end" &&
    record.message.role === "toolResult" &&
    record.message.toolName === tool;
}

async function settledAfterJobResult(host: Supervisor, after: number) {
  const result = await host.wait(isJobResult, after);
  await host.wait((record) => record.type === "agent_settled", host.records.indexOf(result));

  return result;
}

async function jobGroup(directory: string): Promise<number> {
  return vi.waitFor(
    async () => {
      const text = (await readFile(join(directory, "work", "job-group"), "utf8")).trim();
      if (!text) throw new Error("The job did not start");

      return Number(text);
    },
    { timeout: STEP_TIMEOUT_MS, interval: 25 }
  );
}

async function groupGone(group: number): Promise<boolean> {
  for (let index = 0; index < STEP_TIMEOUT_MS / 25 && groupAlive(group); index++)
    await setTimeout(25);

  return !groupAlive(group);
}

describe.skipIf(process.platform !== "linux").concurrent("background jobs", () => {
  test("J1: settles while a job runs, delivers its result once when idle, and keeps its ID after compaction", async () => {
    await withJobs(async (directory, start) => {
      const host = await start();
      await host.prompt("job-barrier");
      const job = await startedJob(host);
      expect(await jobList(host)).toMatchObject([{ job_id: job.job_id, state: "active" }]);
      const after = host.records.length;
      await release(directory, "job-release");
      await settledAfterJobResult(host, after);
      await host.wait(replies("Idle continuation prepared: true"), after);
      const results = await host.jobResults();
      expect(results).toHaveLength(1);
      expect(results[0]?.details).toMatchObject({
        job_id: job.job_id,
        state: "inactive",
        outcome: "completed",
        exit_code: 0
      });
      expect(contentText(results[0]?.content ?? "")).toContain("Fixture job output");

      await host.request({ type: "compact" });
      const reminder = (await host.messages(TASKS_MESSAGE)).at(-1);
      const element = contentText(reminder?.content ?? "").match(
        new RegExp(`<job [^>]*id="${job.job_id}"[^>]*>`)
      )?.[0];
      expect(element).toContain('state="inactive"');
      expect(element).toContain('outcome="completed"');
      await host.prompt("report-context");
      expect(await host.lastText()).toContain(job.job_id);
    });
  });

  test("J1: delivers one job result while busy and while settling after an abort", async () => {
    await withJobs(async (directory, start) => {
      const host = await start();
      let after = host.records.length;
      let work = host.prompt("job-fast-hold");
      await host.wait(isJobEnd, after);
      await release(directory, "run-release");
      await work;
      const records = host.records.slice(after);
      expect(records.filter((record) => record.type === "agent_settled")).toHaveLength(1);
      expect(records.findIndex(replies("background results 1"))).toBeGreaterThan(
        records.findIndex(isJobResult)
      );
      expect(await host.jobResults()).toHaveLength(1);

      await rm(join(directory, "work", "run-release"));
      after = host.records.length;
      work = host.prompt("job-fast-hold").catch(() => undefined);
      await host.wait(isJobEnd, after);
      await host.request({ type: "abort" });
      await work;
      await settledAfterJobResult(host, after);
      await host.wait(replies("Idle continuation prepared: true"), after);
      expect(host.records.slice(after).filter(isJobResult)).toHaveLength(1);
      expect(await host.jobResults()).toHaveLength(2);
    });
  });

  test.each(["turn_end", "settle"] as const)(
    "J1: with resultDelivery %s, delivers a job result that arrives during a tool turn once in the same run",
    async (resultDelivery) => {
      await withJobs(
        async (directory, start) => {
          const host = await start();
          const after = host.records.length;
          const work = host.prompt("job-turn");
          const started = await host.wait(isToolResult("job"), after);
          await host.wait((record) => record.type === "turn_end", host.records.indexOf(started));
          await release(directory, "job-release");
          await host.wait(isJobEnd, after);
          await release(directory, "run-release");
          await work;

          const records = host.records.slice(after);
          const read = records.findIndex(isToolResult("read"));
          const result = records.findIndex(isJobResult);
          const early = records.findIndex(replies("background results 0"));
          expect(read).toBeGreaterThan(-1);
          expect(result).toBeGreaterThan(read);
          expect(records.filter(isJobResult)).toHaveLength(1);

          if (resultDelivery === "turn_end") {
            expect(early).toBe(-1);
          } else {
            expect(early).toBeGreaterThan(read);
            expect(early).toBeLessThan(result);
          }

          expect(records.findIndex(replies("background results 1"))).toBeGreaterThan(result);
          expect(records.filter((record) => record.type === "agent_settled")).toHaveLength(1);
          expect(await host.jobResults()).toHaveLength(1);
        },
        { settings: { "ext.pi-subagents": { jobs: true, resultDelivery } } }
      );
    }
  );

  test("J2: a turn abort leaves a job running; job_abort stops its process group without a result", async () => {
    await withJobs(async (directory, start) => {
      const host = await start();
      const work = host.prompt("job-group-hold").catch((error: unknown) => error);
      const group = await jobGroup(directory);
      await host.request({ type: "abort" });
      await work;
      const job = await startedJob(host);
      expect(await jobList(host)).toMatchObject([{ job_id: job.job_id, state: "active" }]);
      expect(groupAlive(group)).toBe(true);

      await host.prompt(`job-abort-id ${job.job_id}`);
      const aborted = (await host.results("job_abort")).at(-1);
      expect(aborted?.isError).toBe(false);
      expect(jobDetailsSchema.parse(aborted?.details)).toMatchObject({
        job_id: job.job_id,
        state: "inactive",
        outcome: "cancelled"
      });
      expect(await groupGone(group)).toBe(true);
      expect(host.records.some(isJobResult)).toBe(false);
      expect(await host.jobResults()).toEqual([]);

      await host.prompt(`job-abort-id ${job.job_id}`);
      expect(contentText((await host.results("job_abort")).at(-1)?.content ?? "")).toContain(
        "Job is inactive"
      );
      await host.prompt("job-abort-id 00000000-0000-0000-0000-000000000000");
      expect(contentText((await host.results("job_abort")).at(-1)?.content ?? "")).toContain(
        "Unknown job"
      );
    });
  });

  test("J2: tree, fork, switch, and reload each stop the job's process group without a result", async () => {
    await withJobs(async (directory, start) => {
      const host = await start();
      await host.prompt("reply");
      const saved = (await host.state()).sessionFile!;
      await host.request({ type: "new_session" });
      await host.prompt("reply");
      const anchor = (await host.entries()).at(-1)!.id;

      for (const action of ["tree", "fork", "switch", "reload"]) {
        await rm(join(directory, "work", "job-group"), { force: true });
        await host.prompt("job-group");
        const group = await jobGroup(directory);

        if (action === "tree")
          await host.request({ type: "prompt", message: `/fixture-tree ${anchor}` });
        else if (action === "fork")
          await host.request({ type: "prompt", message: `/fixture-parent-fork ${anchor}` });
        else if (action === "switch")
          await host.request({ type: "switch_session", sessionPath: saved });
        else await host.request({ type: "prompt", message: "/fixture-reload" });

        expect(await groupGone(group), action).toBe(true);
        expect(host.records.some(isJobResult), action).toBe(false);
      }
    });
  });

  test("J2: a child's exit stops its job's process group", async () => {
    await withJobs(async (directory, start) => {
      const host = await start();
      const work = host.prompt("delegate-job");
      const group = await jobGroup(directory);
      await release(directory, "run-release");
      await work;
      expect(detailsSchema.parse((await host.results()).at(-1)?.details).state).toBe("completed");
      expect(await groupGone(group)).toBe(true);
    });
  });

  test.for(["print", "json"] as const)(
    "J2: %s mode stops the job's process group at exit",
    async (mode) => {
      const args = () => [...(mode === "json" ? ["--mode", "json"] : []), "job-group-hold"];

      await withPrint(
        args,
        async (run, directory) => {
          const group = await jobGroup(directory);
          await release(directory, "run-release");
          expect((await run).stdout).toContain("Background job started");
          expect(await groupGone(group)).toBe(true);
        },
        { settings: JOBS }
      );
    }
  );

  test("J6: a print run waits for a job with hold_run, and its result continues the run", async () => {
    await withPrint(
      () => ["held-job-waited"],
      async (run) => {
        const { stdout } = await run;
        expect(stdout).toContain("background results 1");
        expect(stdout).toContain("Fixture job output");
      },
      { settings: JOBS }
    );
  });

  test("J2, J3: graceful exit stops a job without a result; restores jobs on the selected ancestry, and a job without an end entry as cancelled", async () => {
    await withJobs(async (directory, start) => {
      const host = await start();
      await host.prompt("reply");
      const before = (await host.entries()).at(-1)!.id;
      const after = host.records.length;
      await host.prompt("job-barrier");
      const first = await startedJob(host);
      await release(directory, "job-release");
      await settledAfterJobResult(host, after);
      const leaf = (await host.entries()).at(-1)!.id;
      const completed = {
        job_id: first.job_id,
        state: "inactive",
        outcome: "completed",
        exit_code: 0
      };

      await host.request({ type: "prompt", message: `/fixture-tree ${before}` });
      expect(await jobList(host)).toEqual([]);
      await host.request({ type: "prompt", message: `/fixture-tree ${leaf}` });
      expect(await jobList(host)).toMatchObject([completed]);

      await host.prompt("job-group");
      const second = await startedJob(host);
      const group = await jobGroup(directory);
      const { sessionId } = await host.state();
      const results = host.records.filter(isJobResult).length;
      expect(await host.stop()).toMatchObject({ code: 0, signal: null });
      expect(await groupGone(group)).toBe(true);
      expect(host.records.filter(isJobResult)).toHaveLength(results);

      const restarted = await start({ sessionId });
      expect(await jobList(restarted)).toMatchObject([
        completed,
        { job_id: second.job_id, state: "inactive", outcome: "cancelled", exit_code: null }
      ]);
      expect(
        (await restarted.entries()).filter(
          (entry) =>
            entry.type === "custom" &&
            entry.customType === JOB_END_ENTRY &&
            z.object({ job_id: z.string() }).parse(entry.data).job_id === second.job_id
        )
      ).toEqual([]);
    });
  });

  test("J4: runs jobs with the shell path and command prefix", async () => {
    await withJobs(async (directory, start) => {
      const shell = join(directory, "agent", "fixture-shell");
      await writeFile(
        shell,
        '#!/bin/sh\nexport FIXTURE_JOB_SHELL=shell-applied\nexec bash "$@"\n',
        { mode: 0o755 }
      );
      const settingsFile = join(directory, "agent", "settings.json");
      const settings = z
        .record(z.string(), z.unknown())
        .parse(JSON.parse(await readFile(settingsFile, "utf8")));
      await writeFile(
        settingsFile,
        JSON.stringify({
          ...settings,
          shellPath: shell,
          shellCommandPrefix: "export FIXTURE_JOB_PREFIX=prefix-applied"
        })
      );
      const host = await start();
      const after = host.records.length;
      await host.prompt("job-shell");
      await settledAfterJobResult(host, after);
      expect(contentText((await host.jobResults())[0]?.content ?? "")).toContain(
        "shell-applied prefix-applied"
      );
    });
  });

  test("J4: hides job tools when another extension owns bash", async () => {
    await withJobs(
      async (_directory, start) => {
        const host = await start();
        await host.wait(
          (record) =>
            record.type === "extension_ui_request" &&
            record.method === "notify" &&
            record.message.includes("another extension owns bash")
        );
        await host.prompt("report-job-tools");
        expect(await host.lastText()).toBe("job tools: false false");
      },
      { extensions: [fileURLToPath(new URL("./foreign-bash.ts", import.meta.url))] }
    );
  });

  test("J4: starts no command when another extension registers bash after the binding opened", async () => {
    await withJobs(
      async (directory, start) => {
        const host = await start();
        await host.prompt("job-marker");
        const [result] = await host.results("job");
        expect(result?.isError).toBe(true);
        expect(contentText(result?.content ?? "")).toBe(
          "Job not started: another extension owns bash"
        );
        expect(await jobList(host)).toEqual([]);
        await expect(readFile(join(directory, "work", "job-ran"))).rejects.toThrow("ENOENT");
      },
      { extensions: [fileURLToPath(new URL("./late-bash.ts", import.meta.url))] }
    );
  });
});
