import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import { SessionManager } from "@earendil-works/pi-coding-agent";

import { lastFlagValue } from "../tasks/tool-schema.ts";

export type NewSession = { file: string; id: string };

export async function createSession({
  cwd,
  launchArgs,
  sessionDir,
  parentSession
}: {
  cwd: string;
  launchArgs: readonly string[];
  sessionDir: string;
  parentSession: string;
}): Promise<NewSession> {
  const manager = SessionManager.create(
    cwd,
    lastFlagValue(launchArgs, "--session-dir") || sessionDir,
    { parentSession }
  );
  const header = manager.getHeader();
  const path = manager.getSessionFile();
  if (!header || path === undefined) throw new Error("Pi named no session file for the subagent");
  const file = resolve(cwd, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(header)}\n`, { flag: "wx" });

  return { file, id: header.id };
}

export async function discardSession(file: string): Promise<void> {
  await rm(file, { force: true }).catch(() => {});
}
