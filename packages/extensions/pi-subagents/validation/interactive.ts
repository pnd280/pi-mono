import { rm } from "node:fs/promises";

import { hostFixture } from "@pi-mono/libs/validation/interactive-host";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { expect, onTestFinished, vi } from "vite-plus/test";

import subagents from "../src/index.ts";
import { killFixtureProcesses, remainingProcesses } from "./processes.ts";
import subagentsFixture, { FIXTURE_PROVIDER } from "./provider.ts";
import { createFixtureWorkspace, fixtureLaunch } from "./workspace.ts";

export const settle = (check: () => unknown) =>
  vi.waitFor(check, { timeout: STEP_TIMEOUT_MS, interval: 25 });

export async function interactiveSupervisor(settings: Record<string, unknown> = {}) {
  const workspace = await createFixtureWorkspace({ settings: { "ext.pi-subagents": settings } });
  onTestFinished(() => rm(workspace, { recursive: true, force: true }));
  const launch = await fixtureLaunch(workspace);
  const [script] = launch.args;
  if (script === undefined) throw new Error("The fixture launch has no script.");
  const fixture = await hostFixture([
    (pi) => subagents(pi, { invocation: { command: launch.command, args: [script] } }),
    subagentsFixture
  ]);
  onTestFinished(async () => {
    await fixture.dispose();
    const leaked = await remainingProcesses(fixture.directory);
    await killFixtureProcesses(fixture.directory);
    expect(leaked, "Processes leaked after the supervisor exited").toEqual([]);
    expect(fixture.extensionErrors).toEqual([]);
  });
  for (const name of Object.keys(process.env)) vi.stubEnv(name, undefined);
  for (const [name, value] of Object.entries(launch.options.env)) vi.stubEnv(name, value);

  const { send } = await fixture.start();
  const model = fixture.modelRuntime.getModel(FIXTURE_PROVIDER, "scripted");
  if (!model) throw new Error("The fixture provider registered no model.");
  await fixture.session.setModel(model);

  return {
    get session() {
      return fixture.session;
    },
    host: fixture.host,
    views: fixture.views,
    cwd: fixture.directory,
    agentDir: fixture.agentDir,
    reload: fixture.reload,
    send
  };
}
