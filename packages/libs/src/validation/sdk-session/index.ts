import { rm } from "node:fs/promises";
import { join } from "node:path";

import type { Provider } from "@earendil-works/pi-ai";
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type CreateAgentSessionOptions,
  type ExtensionContext,
  type ExtensionUIContext,
  type InlineExtension
} from "@earendil-works/pi-coding-agent";
import { expect, onTestFinished, vi } from "vite-plus/test";

import { isolateEnvironment } from "../pi-process/environment.ts";
import { createValidationWorkspace, STEP_TIMEOUT_MS } from "../pi-process/index.ts";

type ExtensionMode = ExtensionContext["mode"];

type ToolSelection = "none" | "extensions" | "default" | string[];

const toolOptions = (
  tools: ToolSelection
): Pick<CreateAgentSessionOptions, "tools" | "noTools"> => {
  if (Array.isArray(tools)) return { tools };
  if (tools === "none") return { noTools: "all" };
  if (tools === "extensions") return { noTools: "builtin" };

  return {};
};

export async function createSdkWorkspace(prefix: string) {
  onTestFinished(() => void vi.unstubAllEnvs());
  const directory = await createValidationWorkspace(prefix);
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  isolateEnvironment(directory);

  return { directory, cwd: join(directory, "work"), agentDir: join(directory, "agent") };
}

export async function createSdkSession(
  { cwd, agentDir }: { cwd: string; agentDir: string },
  options: {
    extensions: InlineExtension[];
    provider?: Provider;
    model?: NonNullable<CreateAgentSessionOptions["model"]>;
    settings?: Parameters<typeof SettingsManager.inMemory>[0] | SettingsManager;
    projectTrusted?: boolean;
    sessionManager?: SessionManager;
    contextFiles?: boolean;
    tools?: ToolSelection;
    mode?: ExtensionMode;
    ui?: Partial<ExtensionUIContext>;
  }
) {
  const settingsManager =
    options.settings instanceof SettingsManager
      ? options.settings
      : SettingsManager.inMemory(
          { compaction: { enabled: false }, retry: { enabled: false }, ...options.settings },
          { projectTrusted: options.projectTrusted ?? true }
        );
  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noThemes: true,
    noContextFiles: !options.contextFiles,
    noPromptTemplates: true,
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
  if (options.provider) modelRuntime.registerNativeProvider(options.provider);
  const { session } = await createAgentSession({
    cwd,
    agentDir,
    settingsManager,
    resourceLoader,
    modelRuntime,
    ...(options.model && { model: options.model }),
    thinkingLevel: "off",
    sessionManager: options.sessionManager ?? SessionManager.inMemory(cwd),
    ...toolOptions(options.tools ?? "none")
  });
  const errors: unknown[] = [];
  onTestFinished(async () => {
    await session.abort();
    await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
    session.dispose();
    expect(errors).toEqual([]);
  }, STEP_TIMEOUT_MS);

  const bind = (mode: ExtensionMode) =>
    session.bindExtensions({
      mode,
      ...(options.ui && {
        uiContext: { ...session.extensionRunner.createContext().ui, ...options.ui }
      }),
      onError: (error) => {
        errors.push(error);
      }
    });
  if (options.mode) await bind(options.mode);

  return { session, errors, bind };
}
