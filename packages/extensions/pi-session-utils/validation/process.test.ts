import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { contentText } from "@earendil-works/pi-ai";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import {
  createPiLaunch,
  createValidationWorkspace,
  STEP_TIMEOUT_MS,
  writeFixtureSettings
} from "@pi-mono/libs/validation/pi-process";
import { it, type TestContext } from "vite-plus/test";
import { z } from "zod";

import { FIXTURE_TITLE } from "./fixture.ts";

async function createWorkspace({ onTestFinished }: TestContext) {
  const directory = await createValidationWorkspace("pi-session-utils-process-");
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const parents = join(directory, "parents");
  const source = SessionManager.create(join(directory, "work"), parents);
  await mkdir(parents);
  const file = source.getSessionFile()!;
  await writeFile(file, `${JSON.stringify(source.getHeader())}\n`);

  return { directory, parent: await realpath(file) };
}

async function run(directory: string, args: string[]) {
  const launch = await createPiLaunch({
    directory,
    args: [
      "--no-extensions",
      "--no-skills",
      "--no-themes",
      "--no-prompt-templates",
      "--no-context-files",
      "--no-tools",
      "-e",
      fileURLToPath(new URL("../index.ts", import.meta.url)),
      "-e",
      fileURLToPath(new URL("fixture.ts", import.meta.url)),
      "--print",
      "--model",
      "fixture/offline",
      "--mode",
      "json",
      ...args
    ]
  });
  const execution = promisify(execFile)(launch.command, launch.args, {
    ...launch.options,
    timeout: STEP_TIMEOUT_MS
  });
  execution.child.stdin?.end();

  return execution;
}

async function childSessions(directory: string) {
  const root = join(directory, "agent", "sessions");
  if (!existsSync(root)) return [];
  const groups = await readdir(root);

  return (
    await Promise.all(groups.map((group) => SessionManager.listAll(join(root, group))))
  ).flat();
}

const headerSchema = z.object({
  type: z.literal("session"),
  parentSession: z.string(),
  cwd: z.string()
});

it("sets the parent before JSON output, preserves it across reload, and does not reapply it to a new child", async (context) => {
  const { expect } = context;
  const { directory, parent } = await createWorkspace(context);
  const before = await readFile(parent, "utf8");
  const { stdout, stderr } = await run(directory, [
    "--parent-session",
    parent,
    "/fixture-append",
    "/fixture-reload",
    "/sesh create-empty-child",
    "/fixture-append"
  ]);
  expect(stderr).toBe("");
  const value: unknown = JSON.parse(stdout.split("\n")[0]!);
  expect(headerSchema.parse(value).parentSession).toBe(parent);
  const sessions = await childSessions(directory);
  expect(sessions).toHaveLength(2);
  const firstChild = sessions.find((session) => session.parentSessionPath === parent)!;
  expect(firstChild).toBeDefined();
  expect(sessions.some((session) => session.parentSessionPath === firstChild.path)).toBe(true);
  expect(await readFile(parent, "utf8")).toBe(before);
});

it("/sesh persist switches Pi to the saved file, so later turns see the history, are saved there, and name it with the title model", async (context) => {
  const { expect } = context;
  const directory = await createValidationWorkspace("pi-session-utils-persist-");
  context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
  await writeFixtureSettings(directory, {
    "ext.pi-session-utils": {
      titleModel: { model: "fixture/title", thinkingLevel: "off" },
      autoTitle: true
    }
  });

  const { stderr } = await run(directory, [
    "--no-session",
    "First request",
    "/sesh persist",
    "Second request",
    "/fixture-await-name"
  ]);

  expect(stderr).toBe("");
  const sessions = await childSessions(directory);
  expect(sessions).toHaveLength(1);
  const saved = SessionManager.open(sessions[0]!.path);
  expect(saved.getSessionName()).toBe(FIXTURE_TITLE);
  expect(
    saved
      .buildSessionContext()
      .messages.flatMap((message) =>
        message.role === "assistant" || message.role === "user"
          ? [contentText(message.content)]
          : []
      )
  ).toEqual([
    "First request",
    "Seen: First request",
    "Second request",
    "Seen: First request | Second request"
  ]);
});
