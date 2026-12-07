import { rm } from "node:fs/promises";
import { join } from "node:path";

import type { Provider } from "@earendil-works/pi-ai";
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type AgentSession,
  type CreateAgentSessionOptions,
  type ExtensionUIContext,
  type InlineExtension
} from "@earendil-works/pi-coding-agent";
import { expect, onTestFinished, vi } from "vite-plus/test";

import { isolateEnvironment } from "../pi-process/environment.ts";
import { createValidationWorkspace } from "../pi-process/index.ts";

export type SdkWorkspace = { directory: string; cwd: string; agentDir: string };

export type SdkSessionOptions = {
  extensions: InlineExtension[];
  provider: Provider;
  model: NonNullable<CreateAgentSessionOptions["model"]>;
  settings?: Parameters<typeof SettingsManager.inMemory>[0];
  projectTrusted?: boolean;
  sessionManager?: SessionManager;
  mode: "rpc" | "tui";
  ui?: Partial<ExtensionUIContext>;
  appendSystemPrompt?: string;
};

export async function createSdkWorkspace(prefix: string): Promise<SdkWorkspace> {
  onTestFinished(() => void vi.unstubAllEnvs());
  const directory = await createValidationWorkspace(prefix);
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  isolateEnvironment(directory);

  return { directory, cwd: join(directory, "work"), agentDir: join(directory, "agent") };
}

export async function createSdkSession(
  { cwd, agentDir }: SdkWorkspace,
  options: SdkSessionOptions
): Promise<{ session: AgentSession; errors: unknown[] }> {
  const settingsManager = SettingsManager.inMemory(
    { compaction: { enabled: false }, retry: { enabled: false }, ...options.settings },
    options.projectTrusted === undefined ? {} : { projectTrusted: options.projectTrusted }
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
    ...(options.appendSystemPrompt === undefined
      ? {}
      : { appendSystemPrompt: [options.appendSystemPrompt] }),
    extensionFactories: options.extensions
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
  modelRuntime.registerNativeProvider(options.provider);
  const { session } = await createAgentSession({
    cwd,
    agentDir,
    settingsManager,
    resourceLoader,
    modelRuntime,
    model: options.model,
    thinkingLevel: "off",
    sessionManager: options.sessionManager ?? SessionManager.inMemory(cwd),
    noTools: "all"
  });
  onTestFinished(async () => {
    await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
    session.dispose();
  });
  const errors: unknown[] = [];
  await session.bindExtensions({
    mode: options.mode,
    ...(options.ui && {
      uiContext: { ...session.extensionRunner.createContext().ui, ...options.ui }
    }),
    onError: (error) => {
      errors.push(error);
    }
  });

  return { session, errors };
}
