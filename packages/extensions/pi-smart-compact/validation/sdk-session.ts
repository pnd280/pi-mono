import { join } from "node:path";

import { fauxAssistantMessage, type Api, type Model } from "@earendil-works/pi-ai";
import {
  createAgentSessionFromServices,
  createAgentSessionRuntime,
  createAgentSessionServices,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type ExtensionAPI
} from "@earendil-works/pi-coding-agent";
import { createSdkWorkspace } from "@pi-mono/libs/validation/sdk-session";
import { Type } from "typebox";
import { expect, onTestFinished } from "vite-plus/test";

async function sdkSessionServices({
  cwd,
  agentDir,
  factories,
  settingsManager
}: {
  cwd: string;
  agentDir: string;
  factories: ((pi: ExtensionAPI) => void)[];
  settingsManager: SettingsManager;
}) {
  const services = await createAgentSessionServices({
    cwd,
    agentDir,
    modelRuntime: await ModelRuntime.create({
      authPath: join(agentDir, "auth.json"),
      modelsPath: null,
      modelsStorePath: join(agentDir, "models-store.json"),
      refreshOnCreate: false,
      allowModelNetwork: false
    }),
    settingsManager,
    resourceLoaderOptions: {
      noExtensions: true,
      noSkills: true,
      noThemes: true,
      noContextFiles: true,
      noPromptTemplates: true,
      extensionFactories: factories
    }
  });
  const { errors } = services.resourceLoader.getExtensions();
  if (errors.length)
    throw new AggregateError(
      errors.map(({ path, error }) => `${path}: ${error}`),
      "Extensions failed to load."
    );

  return services;
}

export function sdkRuntime({
  cwd,
  agentDir,
  factories,
  settings,
  model,
  thinkingLevel
}: {
  cwd: string;
  agentDir: string;
  factories: ((pi: ExtensionAPI) => void)[];
  settings: Parameters<typeof SettingsManager.inMemory>[0];
  model: Model<Api>;
  thinkingLevel: "off" | "high";
}) {
  return createAgentSessionRuntime(
    async ({ cwd: sessionCwd, sessionManager, sessionStartEvent }) => {
      const services = await sdkSessionServices({
        cwd: sessionCwd,
        agentDir,
        factories,
        settingsManager: SettingsManager.inMemory(settings)
      });

      return {
        ...(await createAgentSessionFromServices({
          services,
          sessionManager,
          model,
          thinkingLevel,
          ...(sessionStartEvent ? { sessionStartEvent } : {})
        })),
        services,
        diagnostics: services.diagnostics
      };
    },
    { cwd, agentDir, sessionManager: SessionManager.inMemory(cwd) }
  );
}

export function registerWorkTool(pi: ExtensionAPI, text: () => string) {
  pi.registerTool({
    name: "fixture_work",
    label: "Fixture work",
    description: "Offline fixture",
    parameters: Type.Object({}),
    async execute() {
      return { content: [{ type: "text", text: text() }], details: undefined };
    }
  });
}

export function seedHistory(manager: SessionManager, payload: string) {
  manager.appendMessage({ role: "user", content: payload.repeat(1000), timestamp: Date.now() });
  manager.appendMessage(fauxAssistantMessage("Finished work."));
  manager.appendMessage({
    role: "user",
    content: "CURRENT_REQUEST ".repeat(100),
    timestamp: Date.now()
  });
}

export async function sdkSessionFixture(factories: ((pi: ExtensionAPI) => void)[]) {
  const { cwd, agentDir } = await createSdkWorkspace("pi-smart-compact-sdk-");
  const errors: unknown[] = [];
  const services = await sdkSessionServices({
    cwd,
    agentDir,
    factories,
    settingsManager: SettingsManager.inMemory({
      compaction: { enabled: false },
      retry: { enabled: false }
    })
  });
  const { session } = await createAgentSessionFromServices({
    services,
    sessionManager: SessionManager.inMemory(cwd)
  });
  onTestFinished(async () => {
    try {
      await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
    } finally {
      session.dispose();
    }

    expect(errors).toEqual([]);
  });

  return {
    session,
    agentDir,
    cwd,
    async bind() {
      await session.bindExtensions({ mode: "print", onError: (error) => errors.push(error) });
      expect(errors).toEqual([]);
    }
  };
}
