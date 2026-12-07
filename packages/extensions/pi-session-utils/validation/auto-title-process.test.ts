import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { SessionManager } from "@earendil-works/pi-coding-agent";
import { createValidationWorkspace } from "@pi-mono/libs/validation/pi-process";
import { it } from "vite-plus/test";
import { z } from "zod";

import { stallAbortFile } from "./auto-title-provider.ts";
import { runPi } from "./cli.ts";

it.concurrent.for([
  { mode: "text", prompt: "Opening request", name: "Offline session title", state: "completed" },
  { mode: "json", prompt: "Opening request", name: "Offline session title", state: "completed" },
  { mode: "json", prompt: "stall-title", name: undefined, state: "pending" }
])(
  "keeps $mode output clean and exits with $state naming",
  async ({ mode, prompt, name, state }, { expect, onTestFinished }) => {
    const directory = await createValidationWorkspace("pi-session-utils-auto-title-process-");
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const sessionPath = join(directory, "session.jsonl");

    await writeFile(
      join(directory, "agent", "settings.json"),
      JSON.stringify({
        "ext.pi-session-utils": {
          titleModel: { model: "title-fixture/title", thinkingLevel: "off" },
          autoTitle: true
        }
      })
    );
    const { stdout, stderr } = await runPi(directory, "./auto-title-provider.ts", [
      "--provider",
      "title-fixture",
      "--model",
      "active",
      "--thinking",
      "off",
      "--session",
      sessionPath,
      "--mode",
      mode,
      prompt
    ]);
    expect(stderr).toBe("");

    if (mode === "text") expect(stdout.trim()).toBe("Fixture reply");
    else {
      const events = stdout
        .trim()
        .split("\n")
        .map((line) => {
          const event: unknown = JSON.parse(line);

          return z.object({ type: z.string(), name: z.string().optional() }).parse(event);
        });
      expect(events.some((event) => event.type === "agent_end")).toBe(true);
      expect(stdout).toContain("Fixture reply");
      expect(events.filter((event) => event.type === "session_info_changed")).toEqual(
        name ? [{ type: "session_info_changed", name }] : []
      );
    }

    const saved = SessionManager.open(sessionPath);
    expect(saved.getSessionName()).toBe(name);
    expect(
      saved.getEntries().filter(({ type }) => type === "custom" || type === "custom_message")
    ).toEqual([]);
    if (state === "pending")
      expect(JSON.parse(await readFile(join(directory, "work", stallAbortFile), "utf8"))).toEqual({
        name: "AbortError",
        message: "This operation was aborted"
      });
  }
);
