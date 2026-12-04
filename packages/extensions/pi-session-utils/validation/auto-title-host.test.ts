import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
  fauxAssistantMessage,
  fauxProvider,
  type AssistantMessage,
  type TranscriptContext,
  type Usage
} from "@earendil-works/pi-ai";
import {
  CONFIG_DIR_NAME,
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type AgentSession,
  type ExtensionContext,
  type ExtensionFactory
} from "@earendil-works/pi-coding-agent";
import {
  createValidationWorkspace,
  isolateEnvironment,
  STEP_TIMEOUT_MS
} from "@pi-mono/libs/validation/pi-process";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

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
  projectSettingsDirectory = false,
  ancestorSettings,
  globalSettings = settings,
  extensions = []
}: {
  projectTrusted?: boolean;
  projectSettings?: string;
  projectSettingsDirectory?: boolean;
  ancestorSettings?: string;
  globalSettings?: string;
  extensions?: ExtensionFactory[];
} = {}) {
  const directory = await createValidationWorkspace("pi-session-utils-auto-title-host-");
  const resources: { session?: AgentSession } = {};
  onTestFinished(async () => {
    try {
      try {
        await resources.session?.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
      } finally {
        resources.session?.dispose();
      }
    } finally {
      try {
        await rm(directory, { recursive: true, force: true });
      } finally {
        vi.unstubAllEnvs();
      }
    }
  });
  const cwd = join(directory, "work");
  const agentDir = join(directory, "agent");
  const settingsPath = join(agentDir, "settings.json");
  await writeFile(settingsPath, globalSettings);

  const projectSettingsPath = join(cwd, CONFIG_DIR_NAME, "settings.json");

  if (projectSettings !== undefined) {
    await mkdir(join(cwd, CONFIG_DIR_NAME), { recursive: true });
    await writeFile(projectSettingsPath, projectSettings);
  }

  if (projectSettingsDirectory) await mkdir(projectSettingsPath, { recursive: true });

  if (ancestorSettings !== undefined) {
    await mkdir(join(directory, CONFIG_DIR_NAME), { recursive: true });
    await writeFile(join(directory, CONFIG_DIR_NAME, "settings.json"), ancestorSettings);
  }

  isolateEnvironment(directory);
  const titleRequests: TranscriptContext[] = [];
  const faux = fauxProvider({
    provider: "title-fixture",
    models: [{ id: "title" }, { id: "project-title" }, { id: "active" }]
  });
  faux.setResponses(
    Array.from({ length: 20 }, () => (context, _options, _state, model) => {
      if (model.id !== "active") titleRequests.push(context);
      if (model.id === "project-title") return fauxAssistantMessage("Project session title");

      return fauxAssistantMessage(model.id === "title" ? "Offline session title" : "Fixture reply");
    })
  );
  const settingsManager = SettingsManager.inMemory(
    { compaction: { enabled: false }, retry: { enabled: false } },
    { projectTrusted }
  );
  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noThemes: true,
    noContextFiles: true,
    noPromptTemplates: true,
    extensionFactories: [sessionUtils, ...extensions]
  });
  await resourceLoader.reload();
  expect(resourceLoader.getExtensions().errors).toEqual([]);
  const modelRuntime = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"),
    modelsPath: null,
    modelsStorePath: join(agentDir, "models-store.json"),
    refreshOnCreate: false,
    allowModelNetwork: false
  });
  modelRuntime.registerNativeProvider(faux.provider);
  const { session } = await createAgentSession({
    cwd,
    agentDir,
    settingsManager,
    resourceLoader,
    modelRuntime,
    model: faux.getModel("active")!,
    thinkingLevel: "off",
    sessionManager: SessionManager.create(cwd),
    noTools: "all"
  });
  resources.session = session;
  const notify = vi.fn<ExtensionContext["ui"]["notify"]>();
  const errors: unknown[] = [];
  await session.bindExtensions({
    mode: "tui",
    uiContext: { ...session.extensionRunner.createContext().ui, notify },
    onError: (error) => {
      errors.push(error);
    }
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
    settingsPath,
    projectSettingsPath,
    command
  };
}

it("cancels superseded and cleared naming while the agent is busy", async () => {
  const fixture = await host();
  const runner = fixture.session.extensionRunner;
  const handler = runner.getCommand("sesh")!.handler;
  const ctx = runner.createCommandContext();
  const busy = { ...ctx, isIdle: () => false };
  fixture.session.sessionManager.appendMessage({ role: "user", content: "Request", timestamp: 0 });
  const first = Promise.withResolvers<ReturnType<typeof fauxAssistantMessage>>();
  const second = Promise.withResolvers<ReturnType<typeof fauxAssistantMessage>>();
  fixture.faux.setResponses([() => first.promise, () => second.promise]);
  const stream = vi.spyOn(fixture.faux.provider, "streamSimple");
  const old = handler("auto-name", busy);
  await vi.waitFor(() => expect(stream).toHaveBeenCalledOnce(), { timeout: STEP_TIMEOUT_MS });
  const latest = handler("auto-name", busy);
  await vi.waitFor(() => expect(stream).toHaveBeenCalledTimes(2), { timeout: STEP_TIMEOUT_MS });
  expect(stream.mock.calls[0]?.[2]?.signal?.aborted).toBe(true);
  await handler(" auto-name clear ", busy);
  expect(stream.mock.calls[1]?.[2]?.signal?.aborted).toBe(true);
  await Promise.all([old, latest]);
  first.resolve(fauxAssistantMessage("Old title"));
  second.resolve(fauxAssistantMessage("Late title"));
  expect(fixture.session.sessionManager.getSessionName()).toBeUndefined();
  expect(fixture.errors).toEqual([]);
});

it("counts every title response in session stats, including superseded and cancelled ones", async () => {
  const fixture = await host();
  const sm = fixture.session.sessionManager;
  const provider = fixture.faux.provider;
  const send = provider.streamSimple.bind(provider);
  const responses: Promise<AssistantMessage>[] = [];
  const stream = vi.spyOn(provider, "streamSimple").mockImplementation((model, ...request) => {
    const events = send(model, ...request);
    if (model.id === "title") responses.push(events.result());

    return events;
  });

  await fixture.session.prompt("Opening request");
  await vi.waitFor(() => expect(sm.getSessionName()).toBe("Offline session title"), {
    timeout: STEP_TIMEOUT_MS
  });
  const first = Promise.withResolvers<ReturnType<typeof fauxAssistantMessage>>();
  const second = Promise.withResolvers<ReturnType<typeof fauxAssistantMessage>>();
  fixture.faux.setResponses([() => first.promise, () => second.promise]);
  const calls = stream.mock.calls.length;
  const old = fixture.session.prompt("/sesh auto-name");
  await vi.waitFor(() => expect(stream).toHaveBeenCalledTimes(calls + 1), {
    timeout: STEP_TIMEOUT_MS
  });
  const latest = fixture.session.prompt("/sesh auto-name");
  await vi.waitFor(() => expect(stream).toHaveBeenCalledTimes(calls + 2), {
    timeout: STEP_TIMEOUT_MS
  });
  await fixture.session.prompt("/sesh auto-name clear");
  await Promise.all([old, latest]);
  first.resolve(fauxAssistantMessage("Superseded title"));
  second.resolve(fauxAssistantMessage("A much longer cancelled generation title"));

  const titleResponses = await Promise.all(responses);
  expect(titleResponses.map(({ stopReason }) => stopReason)).toEqual([
    "stop",
    "aborted",
    "aborted"
  ]);
  const titleOutputs = titleResponses.map(({ usage }) => usage.output);
  expect(new Set(titleOutputs).size).toBe(3);
  const usages = [
    ...sm
      .getEntries()
      .flatMap((entry) =>
        entry.type === "message" && entry.message.role === "assistant" ? [entry.message.usage] : []
      ),
    ...titleResponses.map(({ usage }) => usage)
  ];
  const sum = (field: (usage: Usage) => number) =>
    usages.reduce((total, usage) => total + field(usage), 0);
  const input = sum((usage) => usage.input);
  const output = sum((usage) => usage.output);
  const cacheRead = sum((usage) => usage.cacheRead);
  const cacheWrite = sum((usage) => usage.cacheWrite);
  await vi.waitFor(
    () =>
      expect(fixture.session.getSessionStats()).toMatchObject({
        tokens: {
          input,
          output,
          cacheRead,
          cacheWrite,
          total: input + output + cacheRead + cacheWrite
        },
        cost: sum((usage) => usage.cost.total)
      }),
    { timeout: STEP_TIMEOUT_MS }
  );
  expect(fixture.errors).toEqual([]);
});

it.each([
  { failure: "missing settings", globalSettings: "{}" },
  {
    failure: "invalid merged settings",
    projectTrusted: true,
    projectSettings: titleSettings({ thinkingLevel: "automatic" })
  },
  {
    failure: "non-boolean autoTitle",
    globalSettings: JSON.stringify({
      "ext.pi-session-utils": { titleModel: titleConfig, autoTitle: "false" }
    })
  },
  { failure: "model only", globalSettings: titleSettings({ model: "title-fixture/title" }, true) },
  { failure: "thinking level only", globalSettings: titleSettings({ thinkingLevel: "off" }, true) },
  { failure: "malformed project JSON", projectTrusted: true, projectSettings: "{malformed" },
  {
    failure: "unknown section key",
    projectTrusted: true,
    projectSettings: titleSettings(titleConfig),
    globalSettings: JSON.stringify({
      "ext.pi-session-utils": { titleModel: titleConfig, autoTitle: true, unknown: true }
    })
  },
  {
    failure: "unknown titleModel key",
    projectTrusted: true,
    projectSettings: titleSettings({ ...titleConfig, unknown: true })
  },
  { failure: "unreadable project settings", projectTrusted: true, projectSettingsDirectory: true },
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
  expect(fixture.notify).toHaveBeenCalledWith(expect.any(String), "warning");
  expect(stream).toHaveBeenCalledOnce();
  expect(stream.mock.calls[0]?.[0].id).toBe("active");
  expect(fixture.titleRequests).toEqual([]);
  expect(fixture.errors).toEqual([]);
});

it.each([
  { scope: "untrusted project", projectTrusted: false, ancestor: false, selected: false },
  { scope: "trusted project", projectTrusted: true, ancestor: false, selected: true },
  { scope: "ancestor of a trusted project", projectTrusted: true, ancestor: true, selected: false }
])(
  "selects the naming provider only from global or trusted project settings: $scope",
  async ({ projectTrusted, ancestor, selected }) => {
    const projectSettings = titleSettings({ model: "project-title-fixture/title" });
    const fixture = await host({
      projectTrusted,
      ...(selected && { globalSettings: titleSettings({ thinkingLevel: "off" }, true) }),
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
      () =>
        expect(fixture.session.sessionManager.getSessionName()).toBe(
          selected ? "Project session title" : "Offline session title"
        ),
      { timeout: STEP_TIMEOUT_MS }
    );
    await fixture.command();
    expect(
      fixture.session.sessionManager
        .getEntries()
        .filter(({ type }) => type === "custom" || type === "custom_message")
    ).toEqual([]);
    expect(projectStream).toHaveBeenCalledTimes(selected ? 2 : 0);
    expect(fixture.titleRequests).toHaveLength(selected ? 0 : 2);
    if (!ancestor)
      expect(await readFile(fixture.projectSettingsPath, "utf8")).toBe(projectSettings);
    expect(fixture.errors).toEqual([]);
  }
);

it("reports naming authentication failure without exposing credential-bearing errors", async () => {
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
  expect(fixture.errors).toEqual([]);
});

it("ends naming on its deadline when the provider stalls, keeping the session name", async () => {
  const fixture = await host();
  const sm = fixture.session.sessionManager;
  sm.appendMessage({ role: "user", content: "Request", timestamp: 0 });
  fixture.session.setSessionName("Existing title");
  fixture.faux.setResponses([() => new Promise<never>(() => {})]);
  const stream = vi.spyOn(fixture.faux.provider, "streamSimple");
  const deadline = new AbortController();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementationOnce(() => deadline.signal);
  onTestFinished(() => timeout.mockRestore());

  const pending = fixture.session.prompt("/sesh auto-name");
  await vi.waitFor(() => expect(stream).toHaveBeenCalledOnce(), { timeout: STEP_TIMEOUT_MS });
  expect(timeout).toHaveBeenNthCalledWith(1, 15_000);
  deadline.abort(new DOMException("The operation timed out.", "TimeoutError"));
  await pending;
  expect(stream.mock.calls[0]?.[2]?.signal?.aborted).toBe(true);
  expect(fixture.notify).toHaveBeenLastCalledWith(expect.stringMatching(/timed out/u), "warning");
  expect(sm.getSessionName()).toBe("Existing title");
  expect(fixture.errors).toEqual([]);
});

it("cancels when native /name changes or clears the title, even back to its original value", async () => {
  const fixture = await host();
  fixture.session.sessionManager.appendMessage({ role: "user", content: "Request", timestamp: 0 });
  const stream = vi.spyOn(fixture.faux.provider, "streamSimple");

  let finish = () => {};

  fixture.faux.setResponses([
    () =>
      new Promise((resolve) => {
        finish = () => resolve(fauxAssistantMessage("Stale title"));
      })
  ]);
  const pending = fixture.command();
  await vi.waitFor(() => expect(stream).toHaveBeenCalledOnce(), { timeout: STEP_TIMEOUT_MS });
  expect(fixture.notify).toHaveBeenCalledWith(expect.any(String), "info");
  const progress = fixture.notify.mock.calls.slice();
  fixture.session.setSessionName("Manual title");
  fixture.session.setSessionName("");
  await pending;
  finish();
  expect(fixture.session.sessionManager.getSessionName()).toBeUndefined();
  expect(fixture.notify.mock.calls).toEqual(progress);
  expect(fixture.errors).toEqual([]);
});

it("keeps a title saved without a change event while naming is pending", async () => {
  const fixture = await host();
  const sm = fixture.session.sessionManager;
  sm.appendMessage({ role: "user", content: "Request", timestamp: 0 });
  const stream = vi.spyOn(fixture.faux.provider, "streamSimple");
  const response = Promise.withResolvers<ReturnType<typeof fauxAssistantMessage>>();
  fixture.faux.setResponses([() => response.promise]);
  const pending = fixture.command();
  await vi.waitFor(() => expect(stream).toHaveBeenCalledOnce(), { timeout: STEP_TIMEOUT_MS });
  sm.appendSessionInfo("External title");
  response.resolve(fauxAssistantMessage("Late title"));
  await pending;
  expect(sm.getSessionName()).toBe("External title");
  expect(fixture.errors).toEqual([]);
});

it("cancels when tree navigation completes", async () => {
  const fixture = await host();
  const sm = fixture.session.sessionManager;
  const targetId = sm.appendMessage({ role: "user", content: "Request", timestamp: 0 });
  sm.appendMessage({ role: "user", content: "Later request", timestamp: 1 });
  const stream = vi.spyOn(fixture.faux.provider, "streamSimple");

  let finish = () => {};

  fixture.faux.setResponses([
    () =>
      new Promise((resolve) => {
        finish = () => resolve(fauxAssistantMessage("Stale branch title"));
      })
  ]);
  const pending = fixture.command();
  await vi.waitFor(() => expect(stream).toHaveBeenCalledOnce(), { timeout: STEP_TIMEOUT_MS });
  expect(await fixture.session.navigateTree(targetId)).toMatchObject({ cancelled: false });
  const canceled = stream.mock.calls[0]?.[2]?.signal?.aborted;
  finish();
  await pending;
  expect(canceled).toBe(true);
  expect(sm.getSessionName()).toBeUndefined();
  expect(fixture.errors).toEqual([]);
});

it("cancels automatic naming when the run is aborted after the agent loop ends", async () => {
  const settle = Promise.withResolvers<void>();
  let settling = false;
  const fixture = await host({
    extensions: [
      (pi) => {
        pi.on("agent_before_settle", async () => {
          settling = true;
          await settle.promise;
        });
      }
    ]
  });
  const title = Promise.withResolvers<ReturnType<typeof fauxAssistantMessage>>();
  fixture.faux.setResponses(
    Array.from(
      { length: 2 },
      () => (_context, _options, _state, model) =>
        model.id === "title" ? title.promise : fauxAssistantMessage("Fixture reply")
    )
  );
  const stream = vi.spyOn(fixture.faux.provider, "streamSimple");
  const prompt = fixture.session.prompt("Opening request");
  await vi.waitFor(
    () => {
      expect(settling).toBe(true);
      expect(stream.mock.calls.some(([model]) => model.id === "title")).toBe(true);
    },
    { timeout: STEP_TIMEOUT_MS }
  );
  const abort = fixture.session.abort();
  title.resolve(fauxAssistantMessage("Title after user abort"));
  await new Promise((resolve) => setImmediate(resolve));
  expect(fixture.session.sessionManager.getSessionName()).toBeUndefined();
  settle.resolve();
  await abort;
  await prompt;
  const request = stream.mock.calls.find(([model]) => model.id === "title");
  expect(request?.[2]?.signal?.aborted).toBe(true);
  expect(fixture.session.sessionManager.getSessionName()).toBeUndefined();
  expect(fixture.errors).toEqual([]);
});

it("stops naming requests when /reload finds the settings removed", async () => {
  const fixture = await host();
  await fixture.session.prompt("Opening request");
  await vi.waitFor(() => expect(fixture.titleRequests).toHaveLength(1), {
    timeout: STEP_TIMEOUT_MS
  });
  await writeFile(fixture.settingsPath, "{}");
  await fixture.session.reload();
  await fixture.command();
  expect(fixture.titleRequests).toHaveLength(1);
  expect(fixture.notify).toHaveBeenCalledWith(expect.any(String), "warning");
  expect(fixture.errors).toEqual([]);
});
