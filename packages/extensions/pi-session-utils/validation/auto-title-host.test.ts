import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import {
  CONFIG_DIR_NAME,
  SessionManager,
  type ExtensionContext
} from "@earendil-works/pi-coding-agent";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { createSdkSession, createSdkWorkspace } from "@pi-mono/libs/validation/sdk-session";
import { expect, it, vi } from "vite-plus/test";

import sessionUtils from "../index.ts";

const titleSettings = (titleModel: unknown, autoTitle?: boolean) =>
  JSON.stringify({ "ext.pi-session-utils": { titleModel, autoTitle } });
const titleConfig = { model: "title-fixture/title", thinkingLevel: "off" };
const settings = JSON.stringify({
  theme: "light",
  "ext.pi-session-utils": { titleModel: titleConfig, autoTitle: true }
});

async function host({
  projectTrusted = false,
  projectSettings,
  ancestorSettings,
  globalSettings = settings
}: {
  projectTrusted?: boolean;
  projectSettings?: string;
  ancestorSettings?: string;
  globalSettings?: string;
} = {}) {
  const workspace = await createSdkWorkspace("pi-session-utils-auto-title-host-");
  const { directory, cwd, agentDir } = workspace;
  await writeFile(join(agentDir, "settings.json"), globalSettings);
  const projectSettingsPath = join(cwd, CONFIG_DIR_NAME, "settings.json");

  if (projectSettings !== undefined) {
    await mkdir(join(cwd, CONFIG_DIR_NAME), { recursive: true });
    await writeFile(projectSettingsPath, projectSettings);
  }

  if (ancestorSettings !== undefined) {
    await mkdir(join(directory, CONFIG_DIR_NAME), { recursive: true });
    await writeFile(join(directory, CONFIG_DIR_NAME, "settings.json"), ancestorSettings);
  }

  const titleRequests: string[] = [];
  const faux = fauxProvider({
    provider: "title-fixture",
    models: [{ id: "title" }, { id: "active" }]
  });
  faux.setResponses(
    Array.from({ length: 20 }, () => (_context, _options, _state, model) => {
      if (model.id !== "active") titleRequests.push(model.id);

      return fauxAssistantMessage(model.id === "title" ? "Offline session title" : "Fixture reply");
    })
  );
  const notify = vi.fn<ExtensionContext["ui"]["notify"]>();
  const { session, errors } = await createSdkSession(workspace, {
    extensions: [sessionUtils],
    provider: faux.provider,
    model: faux.getModel("active")!,
    projectTrusted,
    sessionManager: SessionManager.create(cwd),
    mode: "tui",
    ui: { notify }
  });

  const command = async (args = "") => {
    const runner = session.extensionRunner;
    await runner.getCommand("sesh")!.handler(`auto-name ${args}`, runner.createCommandContext());
  };

  return {
    session,
    faux,
    titleRequests,
    notify,
    errors,
    globalSettingsPath: join(agentDir, "settings.json"),
    command
  };
}

it.each([
  {
    failure: "invalid merged settings",
    projectTrusted: true,
    projectSettings: titleSettings({ thinkingLevel: "automatic" })
  },
  {
    failure: "unavailable model",
    globalSettings: titleSettings({ model: "missing/title", thinkingLevel: "off" }, true)
  },
  {
    failure: "unsupported thinking level",
    globalSettings: titleSettings({ model: "title-fixture/title", thinkingLevel: "low" }, true)
  }
])("keeps naming inert with $failure", async (options) => {
  const fixture = await host(options);
  const stream = vi.spyOn(fixture.faux.provider, "streamSimple");
  await fixture.session.prompt("Opening request");
  await fixture.command();
  expect(fixture.session.sessionManager.getSessionName()).toBeUndefined();
  expect(stream).toHaveBeenCalledOnce();
  expect(stream.mock.calls[0]?.[0].id).toBe("active");
  expect(fixture.errors).toEqual([]);
});

it.each([
  { scope: "untrusted project", projectTrusted: false, ancestor: false },
  { scope: "ancestor of a trusted project", projectTrusted: true, ancestor: true }
])(
  "selects the naming provider only from global or trusted project settings: $scope",
  async ({ projectTrusted, ancestor }) => {
    const projectSettings = titleSettings({ model: "project-title-fixture/title" });
    const fixture = await host({
      projectTrusted,
      ...(ancestor ? { ancestorSettings: projectSettings } : { projectSettings })
    });
    const project = fauxProvider({ provider: "project-title-fixture", models: [{ id: "title" }] });
    project.setResponses([
      fauxAssistantMessage("Project session title"),
      fauxAssistantMessage("Project session title")
    ]);
    fixture.session.modelRuntime.registerNativeProvider(project.provider);
    await fixture.session.modelRuntime.refresh({ allowNetwork: false });
    const projectStream = vi.spyOn(project.provider, "streamSimple");
    await fixture.session.prompt("Opening request");
    await vi.waitFor(
      () => expect(fixture.session.sessionManager.getSessionName()).toBe("Offline session title"),
      { timeout: STEP_TIMEOUT_MS }
    );
    await fixture.command();
    expect(projectStream).not.toHaveBeenCalled();
    expect(fixture.titleRequests).toHaveLength(2);
    expect(fixture.errors).toEqual([]);
  }
);

it("reports naming authentication failure without exposing credential-bearing errors, and stops naming after its settings are removed", async () => {
  const fixture = await host();
  await fixture.session.prompt("Opening request");
  await vi.waitFor(
    () => expect(fixture.session.sessionManager.getSessionName()).toBe("Offline session title"),
    { timeout: STEP_TIMEOUT_MS }
  );
  await fixture.command("clear");
  fixture.notify.mockClear();
  const secret = "fixture-private-credential";
  const auth = vi
    .spyOn(fixture.faux.provider.auth.apiKey!, "resolve")
    .mockRejectedValue(new Error(`Authentication failed with Bearer ${secret}`));
  const stream = vi.spyOn(fixture.faux.provider, "streamSimple");

  await fixture.command();

  expect(auth).toHaveBeenCalledOnce();
  expect(stream).not.toHaveBeenCalled();
  expect(fixture.notify).toHaveBeenCalledWith(expect.any(String), "warning");
  expect(JSON.stringify(fixture.notify.mock.calls)).not.toContain(secret);
  expect(fixture.session.sessionManager.getSessionName()).toBeUndefined();

  auth.mockRestore();
  await writeFile(fixture.globalSettingsPath, JSON.stringify({ theme: "light" }));
  await fixture.session.reload();
  const titleRequests = fixture.titleRequests.length;
  stream.mockClear();
  await fixture.session.prompt("Request after reload");
  await fixture.command();
  expect(stream).toHaveBeenCalledOnce();
  expect(stream.mock.calls[0]?.[0].id).toBe("active");
  expect(fixture.titleRequests).toHaveLength(titleRequests);
  expect(fixture.session.sessionManager.getSessionName()).toBeUndefined();
  expect(fixture.errors).toEqual([]);
});
