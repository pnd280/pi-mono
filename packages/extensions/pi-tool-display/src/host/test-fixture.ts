import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SettingsManager,
  type AgentSession,
  type SessionManager
} from "@earendil-works/pi-coding-agent";
import { expect } from "vite-plus/test";

type LoaderOptions = ConstructorParameters<typeof DefaultResourceLoader>[0];

export async function offlineSession(
  options: Pick<LoaderOptions, "additionalExtensionPaths" | "extensionFactories"> & {
    cwd: string;
    agentDir: string;
    settingsManager?: SettingsManager;
    sessionManager: SessionManager;
  }
) {
  const {
    sessionManager,
    settingsManager = SettingsManager.create(options.cwd, options.agentDir),
    ...loader
  } = options;
  const { cwd, agentDir } = loader;
  const resourceLoader = new DefaultResourceLoader({
    ...loader,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true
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
  const { session } = await createAgentSession({
    cwd,
    agentDir,
    settingsManager,
    resourceLoader,
    modelRuntime,
    sessionManager
  });

  return { session, resourceLoader, modelRuntime };
}

export async function reloadDefaultTools(
  session: AgentSession,
  directory: string,
  afterReload?: () => Promise<void>
) {
  await session.bindExtensions({});

  for (const defaultTools of [["read", "grep"], ["read"]]) {
    await writeFile(join(directory, "settings.json"), JSON.stringify({ defaultTools }));
    await session.reload();
    expect(session.getActiveToolNames()).toEqual(
      expect.arrayContaining(["read", "bash", "edit", "write", "grep"])
    );
    await afterReload?.();
  }
}
