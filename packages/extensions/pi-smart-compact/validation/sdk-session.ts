import { join } from "node:path";

import {
  createAgentSessionFromServices,
  createAgentSessionServices,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type ExtensionAPI,
  type ToolDefinition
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

export function registerWorkTool(
  pi: ExtensionAPI,
  text: (ctx: Parameters<ToolDefinition["execute"]>[4]) => Promise<string>
) {
  pi.registerTool({
    name: "fixture_work",
    label: "Fixture work",
    description: "Offline fixture",
    parameters: Type.Object({}),
    async execute(_id, _args, _signal, _update, ctx) {
      return { content: [{ type: "text", text: await text(ctx) }], details: undefined };
    }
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
