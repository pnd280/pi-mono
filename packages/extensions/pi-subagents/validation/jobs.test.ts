import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { contentText } from "@earendil-works/pi-ai";
import { describe, expect, test } from "vite-plus/test";
import { z } from "zod";

import { JOB_RESULT_MESSAGE, jobDetailsSchema } from "../src/contract.ts";
import { isMessage, withFixture } from "./fixture.ts";
import type { Supervisor } from "./supervisor.ts";

const JOBS = { "ext.pi-subagents": { jobs: true } };

function withJobs(
  body: Parameters<typeof withFixture>[0],
  options: Parameters<typeof withFixture>[1] = {}
): Promise<void> {
  return withFixture(body, { settings: JOBS, ...options });
}

async function jobList(host: Supervisor) {
  return z
    .object({ jobs: z.array(z.unknown()) })
    .parse(JSON.parse((await host.command("jobs")).message)).jobs;
}

const isJobResult = isMessage(JOB_RESULT_MESSAGE);

async function settledAfterJobResult(host: Supervisor, after: number) {
  const result = await host.wait(isJobResult, after);
  await host.wait((record) => record.type === "agent_settled", host.records.indexOf(result));

  return result;
}

const MAX_LOG_BYTES = 16 * 1024 * 1024;
const RETENTION_OUTPUT_BYTES = 64 * 64 * 16_384 + Buffer.byteLength("Fixture retention complete\n");

describe.skipIf(process.platform !== "linux").concurrent("background jobs", () => {
  test("runs jobs with the shell path and command prefix", async () => {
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

  test("ends a job log at most 16 MiB and records the omitted bytes", async () => {
    await withJobs(async (directory, start) => {
      const host = await start();
      const after = host.records.length;
      await host.prompt("job-retention");
      const [started] = await host.results("job");
      const { job_id } = jobDetailsSchema.parse(started?.details);
      await settledAfterJobResult(host, after);

      const content = await readFile(join(directory, "tmp", `pi-job-${job_id}.log`));
      expect(content.length).toBeLessThanOrEqual(MAX_LOG_BYTES);
      const headerBytes = content.indexOf(0x0a) + 1;
      const header = z
        .object({ type: z.literal("pi-subagents.job-log"), omitted_bytes: z.int().positive() })
        .parse(JSON.parse(content.subarray(0, headerBytes).toString("utf8")));
      expect(header.omitted_bytes + content.length - headerBytes).toBe(RETENTION_OUTPUT_BYTES);
      expect(content.toString("utf8")).toMatch(/Fixture retention complete\n$/);
    });
  });

  test("hides job tools when another extension owns bash", async () => {
    await withJobs(
      async (_directory, start) => {
        const host = await start();
        await host.wait(
          (record) =>
            record.type === "extension_ui_request" &&
            record.method === "notify" &&
            typeof record.message === "string" &&
            record.message.includes("another extension owns bash")
        );
        await host.prompt("report-job-tools");
        expect(await host.lastText()).toBe("job tools: false false");
      },
      { extensions: [fileURLToPath(new URL("./foreign-bash.ts", import.meta.url))] }
    );
  });

  test("starts no command when another extension registers bash after the binding opened", async () => {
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
