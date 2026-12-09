import { join } from "node:path";

import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SettingsManager,
  type SessionManager
} from "@earendil-works/pi-coding-agent";
import { expect } from "vite-plus/test";

type LoaderOptions = ConstructorParameters<typeof DefaultResourceLoader>[0];

export async function offlineSession(
  options: Pick<LoaderOptions, "extensionFactories"> & {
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
