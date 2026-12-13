import { randomUUID } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";

import type { ExtensionToolContext, SessionEntry } from "@earendil-works/pi-coding-agent";
import { createPiLaunch, STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { createToolContext } from "@pi-mono/libs/validation/tool-context";
import { expect, test, vi } from "vite-plus/test";

import { killFixtureProcesses, processStat } from "../../validation/processes.ts";
import { createFixtureWorkspace } from "../../validation/workspace.ts";
import { Jobs } from "./registry.ts";

async function withJobs(
  body: (jobs: Jobs, ctx: ExtensionToolContext, cwd: string) => Promise<void>
): Promise<void> {
  const directory = await createFixtureWorkspace();
  let jobs: Jobs | undefined;

  try {
    const launch = await createPiLaunch({ directory, args: [] });
    const { cwd } = launch.options;
    const ctx = await createToolContext(cwd);
    for (const key of Object.keys(process.env)) vi.stubEnv(key, undefined);
    for (const [key, value] of Object.entries(launch.options.env)) vi.stubEnv(key, value);
    const entries: SessionEntry[] = [];
    jobs = new Jobs(entries, {
      cwd,
      sessionId: randomUUID(),
      branch: () => entries,
      foreignBash: () => false,
      started: () => {},
      warn: () => {},
      append: (customType, data) => {
        entries.push({
          type: "custom",
          id: randomUUID(),
          parentId: entries.at(-1)?.id ?? null,
          timestamp: new Date().toISOString(),
          customType,
          data
        });
      }
    });
    await body(jobs, ctx, cwd);
  } finally {
    try {
      await killFixtureProcesses(directory);
      await jobs?.shutdown();
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
      await rm(directory, { recursive: true, force: true });
    }
  }
}

test.skipIf(process.platform !== "linux")(
  "stops a background process that the shell left in the job's group when the shell exits",
  async () => {
    await withJobs(async (jobs, ctx, cwd) => {
      const job = await jobs.start(
        {
          description: "Check job group cleanup",
          command: [
            "sh -c 'echo $$ > member; exec sleep 600' >/dev/null 2>&1 &",
            "while [ ! -s member ]; do sleep 0.01; done",
            "echo $$ > shell"
          ].join("\n")
        },
        ctx
      );
      await expect
        .poll(() => jobs.owned(job.job_id).state, { timeout: STEP_TIMEOUT_MS })
        .toBe("inactive");
      expect(jobs.owned(job.job_id)).toMatchObject({ outcome: "completed", exit_code: 0 });
      const member = Number(await readFile(join(cwd, "member"), "utf8"));
      await expect.poll(() => processStat(member), { timeout: STEP_TIMEOUT_MS }).toBeUndefined();
      expect(await processStat(Number(await readFile(join(cwd, "shell"), "utf8")))).toBeUndefined();
    });
  }
);
