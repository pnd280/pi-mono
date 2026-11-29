import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import {
  type AgentSession,
  type CreateAgentSessionRuntimeFactory,
  createAgentSessionFromServices,
  createAgentSessionRuntime,
  createAgentSessionServices,
  SessionManager,
  SettingsManager
} from "@earendil-works/pi-coding-agent";
import {
  createValidationWorkspace,
  isolateEnvironment,
  STEP_TIMEOUT_MS
} from "@pi-mono/libs/validation/pi-process";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import piSessionUtils from "../index.ts";

async function host(settings: string, { fileBacked = false } = {}) {
  const directory = await createValidationWorkspace("pi-session-utils-host-");
  const resources: { runtime?: Awaited<ReturnType<typeof createAgentSessionRuntime>> } = {};
  onTestFinished(async () => {
    try {
      await resources.runtime?.dispose();
    } finally {
      try {
        rmSync(directory, { recursive: true, force: true });
      } finally {
        vi.unstubAllEnvs();
      }
    }
  });
  const cwd = join(directory, "work");
  const agentDir = join(directory, "agent");
  writeFileSync(join(agentDir, "settings.json"), settings);
  isolateEnvironment(directory);
  const state = { cancelNew: false };
  const faux = fauxProvider({
    provider: "title-fixture",
    models: [{ id: "active" }, { id: "title" }]
  });
  const errors: unknown[] = [];

  const createRuntime: CreateAgentSessionRuntimeFactory = async ({
    cwd: sessionCwd,
    sessionManager,
    sessionStartEvent
  }) => {
    const services = await createAgentSessionServices({
      cwd: sessionCwd,
      agentDir,
      settingsManager: SettingsManager.inMemory({
        defaultProvider: "title-fixture",
        defaultModel: "active",
        defaultThinkingLevel: "off",
        compaction: { enabled: false },
        retry: { enabled: false }
      }),
      resourceLoaderOptions: {
        noExtensions: true,
        noSkills: true,
        noThemes: true,
        noContextFiles: true,
        noPromptTemplates: true,
        extensionFactories: [
          piSessionUtils,
          (pi) => {
            pi.registerProvider(faux.provider);
            pi.on("session_before_switch", (event) => {
              if (event.reason === "new" && state.cancelNew) return { cancel: true };
            });
          }
        ]
      }
    });

    return {
      ...(await createAgentSessionFromServices({
        services,
        sessionManager,
        model: faux.getModel("active")!,
        thinkingLevel: "off",
        ...(sessionStartEvent ? { sessionStartEvent } : {}),
        noTools: "all"
      })),
      services,
      diagnostics: services.diagnostics
    };
  };

  const runtime = await createAgentSessionRuntime(createRuntime, {
    cwd,
    agentDir,
    // A file-backed session has a path before Pi writes its first assistant message.
    sessionManager: fileBacked ? SessionManager.create(cwd) : SessionManager.inMemory(cwd)
  });
  resources.runtime = runtime;

  const bind = async (session: AgentSession) => {
    await session.bindExtensions({
      mode: "print",
      onError: (error) => {
        errors.push(error);
      },
      commandContextActions: {
        waitForIdle: () => session.waitForIdle(),
        switchSession: (path, options) => runtime.switchSession(path, options),
        newSession: (options) => runtime.newSession(options),
        fork: (id, options) => runtime.fork(id, options),
        navigateTree: async () => ({ cancelled: false }),
        reload: async () => {}
      }
    });
  };

  runtime.setRebindSession(bind);
  await bind(runtime.session);

  return { runtime, faux, state, errors };
}

// Naming without configuration is covered by the "missing settings" row in auto-title-host.test.ts.
it("persists and creates a child, cancelling naming and preserving only the parent's existing name", async () => {
  const { runtime, faux, state, errors } = await host(
    JSON.stringify({
      "ext.pi-session-utils": {
        titleModel: { model: "title-fixture/title", thinkingLevel: "off" },
        autoTitle: true
      }
    })
  );
  runtime.session.sessionManager.appendMessage({
    role: "user",
    content: "Parent request",
    timestamp: Date.now()
  });
  runtime.session.setSessionName("Parent name");
  const stream = vi.spyOn(faux.provider, "streamSimple");
  const first = Promise.withResolvers<ReturnType<typeof fauxAssistantMessage>>();
  faux.setResponses([() => first.promise]);
  const pendingPersistTitle = runtime.session.prompt("/sesh auto-name");
  await vi.waitFor(() => expect(stream).toHaveBeenCalledOnce(), { timeout: STEP_TIMEOUT_MS });
  await runtime.session.prompt("/sesh persist");
  await pendingPersistTitle;
  expect(stream.mock.calls[0]?.[2]?.signal?.aborted).toBe(true);
  const parentPath = runtime.session.sessionFile!;
  expect(existsSync(parentPath)).toBe(true);
  first.resolve(fauxAssistantMessage("Stale ephemeral title"));
  expect(runtime.session.sessionManager.getSessionName()).toBe("Parent name");
  expect(SessionManager.open(parentPath).getSessionName()).toBe("Parent name");
  expect(runtime.session.sessionManager.isPersisted()).toBe(true);

  for (const manager of [SessionManager.open(parentPath), runtime.session.sessionManager]) {
    expect(manager.buildSessionContext().messages).toEqual([
      expect.objectContaining({ role: "user", content: "Parent request" })
    ]);
  }

  runtime.session.sessionManager.appendMessage({
    role: "user",
    content: "continued after switching",
    timestamp: Date.now()
  });
  expect(SessionManager.open(parentPath).buildSessionContext().messages).toEqual([
    expect.objectContaining({ role: "user", content: "Parent request" }),
    expect.objectContaining({ role: "user", content: "continued after switching" })
  ]);

  const parentEntries = SessionManager.open(parentPath).getEntries();
  const parentId = runtime.session.sessionManager.getSessionId();
  state.cancelNew = true;
  await runtime.session.prompt("/sesh create-empty-child");
  expect(runtime.session.sessionManager.getSessionId()).toBe(parentId);
  expect(runtime.session.sessionFile).toBe(parentPath);
  expect(runtime.session.sessionManager.getEntries()).toEqual(parentEntries);
  state.cancelNew = false;

  const second = Promise.withResolvers<ReturnType<typeof fauxAssistantMessage>>();
  faux.setResponses([() => second.promise]);
  const pendingParentTitle = runtime.session.prompt("/sesh auto-name");
  await vi.waitFor(() => expect(stream).toHaveBeenCalledTimes(2), { timeout: STEP_TIMEOUT_MS });
  await runtime.session.prompt("/sesh create-empty-child");
  await pendingParentTitle;
  expect(stream.mock.calls[1]?.[2]?.signal?.aborted).toBe(true);
  second.resolve(fauxAssistantMessage("Stale parent title"));
  expect(runtime.session.sessionManager.getSessionName()).toBeUndefined();
  expect(runtime.session.sessionManager.getHeader()?.parentSession).toBe(parentPath);
  expect(runtime.session.sessionManager.buildSessionContext().messages).toEqual([]);
  expect(runtime.session.sessionFile).not.toBe(parentPath);
  expect(SessionManager.open(parentPath).getEntries()).toEqual(parentEntries);

  faux.setResponses(
    Array.from(
      { length: 2 },
      () => (_context, _options, _state, model) =>
        fauxAssistantMessage(model.id === "title" ? "Child title" : "Child reply")
    )
  );
  await runtime.session.prompt("Child request");
  await vi.waitFor(
    () => expect(runtime.session.sessionManager.getSessionName()).toBe("Child title"),
    { timeout: STEP_TIMEOUT_MS }
  );
  const childTitleRequest = stream.mock.calls.find(
    ([model, context]) =>
      model.id === "title" &&
      context.messages.some(({ role, content }) => role === "user" && content === "Child request")
  );
  expect(childTitleRequest).toBeDefined();
  expect(SessionManager.open(parentPath).getSessionName()).toBe("Parent name");
  expect(errors).toEqual([]);
});

it("creates no child of a session whose allocated file is not yet written", async () => {
  const { runtime, errors } = await host("{}", { fileBacked: true });
  const parentPath = runtime.session.sessionFile!;
  const parentId = runtime.session.sessionManager.getSessionId();
  expect(existsSync(parentPath)).toBe(false);
  await runtime.session.prompt("/sesh create-empty-child");
  expect(runtime.session.sessionManager.getSessionId()).toBe(parentId);
  expect(runtime.session.sessionFile).toBe(parentPath);
  expect(runtime.session.sessionManager.getHeader()?.parentSession).toBeUndefined();
  expect(existsSync(parentPath)).toBe(false);
  expect(errors).toEqual([]);
});
