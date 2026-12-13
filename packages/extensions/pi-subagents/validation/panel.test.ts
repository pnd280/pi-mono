import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";

import { contentText } from "@earendil-works/pi-ai";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { expect, test } from "vite-plus/test";

import { detailsSchema, RESULT_MESSAGE } from "../src/contract.ts";
import { bounded, waitForFile } from "./fixture.ts";
import { interactiveSupervisor, settle } from "./interactive.ts";
import { fixtureProcesses } from "./processes.ts";

const PANEL_KEY = "\u001b\u0013";
const BACKGROUND_KEY = "\u0002";
const ABORT_KEY = "\u0004";
const ENTER_KEY = "\r";

function toolResults(session: AgentSession) {
  return session.sessionManager
    .getEntries()
    .flatMap((entry) =>
      entry.type === "message" && entry.message.role === "toolResult" ? [entry.message] : []
    );
}

function results(session: AgentSession) {
  return session.sessionManager
    .getEntries()
    .flatMap((entry) =>
      entry.type === "custom_message" && entry.customType === RESULT_MESSAGE
        ? [contentText(entry.content)]
        : []
    );
}

test.skipIf(process.platform !== "linux")(
  "the panel opens only with a usable cancel key, backgrounds a foreground task, and force-stops a task that ignores the abort",
  async () => {
    const supervisor = await interactiveSupervisor();
    const { session, host, views } = supervisor;
    const view = () => stripVTControlCharacters((views.at(-1)?.render(100) ?? []).join("\n"));
    const transcript = () =>
      stripVTControlCharacters(host.documentContainer.render(100).join("\n"));

    const bindKeys = async (bindings: Record<string, string[]>) => {
      await mkdir(supervisor.agentDir, { recursive: true });
      await writeFile(join(supervisor.agentDir, "keybindings.json"), JSON.stringify(bindings));
      await supervisor.reload();
    };

    await bindKeys({ "tui.select.cancel": ["ctrl+c"] });
    supervisor.send(PANEL_KEY);
    await settle(() =>
      expect(transcript()).toContain(
        "Subagents panel requires a tui.select.cancel key other than Ctrl+C"
      )
    );
    expect(views).toEqual([]);
    await bindKeys({});

    const run = session.prompt("delegate-stubborn");
    await waitForFile(join(supervisor.cwd, "interrupted-effect"));
    supervisor.send(PANEL_KEY);
    await settle(() => expect(view()).toContain("Fixture ignore-abort task"));

    supervisor.send(BACKGROUND_KEY);
    await settle(() => expect(toolResults(session)).toHaveLength(1));
    const [call] = toolResults(session);
    expect(call?.toolName).toBe("subagent");
    expect(detailsSchema.parse(call?.details)).toMatchObject({
      state: "running",
      returned: "background"
    });
    expect(results(session)).toEqual([]);

    supervisor.send(ABORT_KEY);
    await bounded(run, "the run after the forced stop");
    expect(results(session)).toEqual([expect.stringContaining("cancelled")]);
    expect(
      (await fixtureProcesses(supervisor.cwd)).filter(({ command }) =>
        command.includes("--mode rpc")
      )
    ).toEqual([]);

    supervisor.send(ENTER_KEY);
    await settle(() => expect(view()).toContain("printf completed > interrupted-effect"));
    expect(view()).toContain("Command aborted");
    expect(view()).not.toContain("Interrupted");
  }
);
