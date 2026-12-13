import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, type Component } from "@earendil-works/pi-tui";
import { hostFixture } from "@pi-mono/libs/validation/interactive-host";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import profiles from "pi-profiles";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import abortGuard from "../index.ts";

async function runningAgent(
  extensions: ((pi: ExtensionAPI) => void)[],
  settings?: Record<string, unknown>
) {
  const fixture = await hostFixture(extensions);
  onTestFinished(fixture.dispose);

  if (settings) {
    mkdirSync(fixture.agentDir, { recursive: true });
    writeFileSync(join(fixture.agentDir, "settings.json"), JSON.stringify(settings));
  }

  const { send } = await fixture.start();
  const { host, session } = fixture;
  const faux = fauxProvider();
  session.modelRuntime.registerNativeProvider(faux.provider);
  await session.setModel(faux.getModel());

  let signal: AbortSignal | undefined;
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  faux.setResponses([
    async (_context, options) => {
      signal = options?.signal;
      const aborted = new Promise((resolve) => {
        options?.signal?.addEventListener("abort", resolve, { once: true });
      });
      entered();
      await aborted;

      return fauxAssistantMessage("Offline response");
    }
  ]);

  return {
    host,
    session,
    aborted: () => signal?.aborted,
    start: async () => {
      const run = session.prompt("Keep working");
      await started;

      return { run };
    },
    send
  };
}

it("keeps a running agent on the first Escape and its repeat, and aborts it on the second", async () => {
  const { session, aborted, start, send } = await runningAgent([abortGuard]);
  const { run } = await start();

  send("\u001b");
  send("\u001b[27;1:2u");
  expect(aborted()).toBe(false);
  expect(session.isStreaming).toBe(true);
  send("\u001b");
  expect(aborted()).toBe(true);
  await run;
  expect(session.isStreaming).toBe(false);
  expect(session.messages.at(-1)).toMatchObject({ role: "assistant", stopReason: "aborted" });
});

it("guards Escape when pi-profiles loads first and labels the editor", async () => {
  const agent = await runningAgent([profiles, abortGuard], {
    "ext.pi-profiles": {
      defaultProfile: "plan",
      profiles: [{ name: "plan", description: "Plan before changing files" }]
    }
  });
  const { host, session } = agent;
  const render = (component: Component) =>
    component.render(80).map(stripTerminalSequences).join("\n");
  const border = () => render(host.editorContainer).split("\n")[0];
  await vi.waitFor(() => expect(border()).toContain(" plan ─"), { timeout: STEP_TIMEOUT_MS });
  const { run } = await agent.start();

  agent.send("\u001b");
  expect(agent.aborted()).toBe(false);
  expect(session.isStreaming).toBe(true);
  expect(render(host.statusContainer)).toContain("escape again to interrupt");
  expect(border()).toContain(" plan ─");
  expect(border()).not.toContain("interrupt");
  agent.send("\u001b");
  expect(agent.aborted()).toBe(true);
  await run;
  expect(session.messages.at(-1)).toMatchObject({ role: "assistant", stopReason: "aborted" });
});
