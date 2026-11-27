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
  type ExtensionFactory,
  type ExtensionUIContext
} from "@earendil-works/pi-coding-agent";
import { expect, onTestFinished, vi } from "vite-plus/test";

import { isolateEnvironment } from "../pi-process/environment.ts";
import { createValidationWorkspace } from "../pi-process/index.ts";

/** A private fixture directory with Pi's `work` directory and agent directory. */
export type SdkWorkspace = { directory: string; cwd: string; agentDir: string };

export type SdkSessionOptions = {
  /** Loaded in order, with no other discovery. */
  extensions: ExtensionFactory[];
  provider: Provider;
  model: NonNullable<CreateAgentSessionOptions["model"]>;
  /** Merged over disabled compaction and retry. */
  settings?: Parameters<typeof SettingsManager.inMemory>[0];
  /** Defaults to Pi's trust default. */
  projectTrusted?: boolean;
  /** Defaults to an in-memory session in the workspace's `cwd`. */
  sessionManager?: SessionManager;
  mode: "rpc" | "tui";
  /** Replaces these members of Pi's default UI context. */
  ui?: Partial<ExtensionUIContext>;
};

/**
 * Creates a workspace and isolates the environment until the test finishes, then removes the workspace and restores every environment stub of the test. Call it in a test; stub other environment values after the call.
 */
export async function createSdkWorkspace(prefix: string): Promise<SdkWorkspace> {
  // Outside a test this throws before the fixture creates anything.
  onTestFinished(() => void vi.unstubAllEnvs());
  const directory = await createValidationWorkspace(prefix);
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  isolateEnvironment(directory);

  return { directory, cwd: join(directory, "work"), agentDir: join(directory, "agent") };
}

/**
 * Binds an offline SDK session that has no tools and no model network access. It emits `session_shutdown` and disposes the session when the test finishes, before the workspace is removed. `errors` collects the errors that extension handlers report.
 */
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
