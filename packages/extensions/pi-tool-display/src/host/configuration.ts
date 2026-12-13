import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { settingsPaths } from "@pi-mono/libs/settings-file";

import { loadDisplaySettings, type DisplaySettings } from "../settings.ts";

export function displaySettings(session: AgentSession): DisplaySettings {
  const manager = session.settingsManager;
  const paths = settingsPaths(session.sessionManager.getCwd());

  return loadDisplaySettings([
    { path: paths.global, settings: manager.getGlobalSettings() },
    ...(manager.isProjectTrusted()
      ? [{ path: paths.project, settings: manager.getProjectSettings() }]
      : [])
  ]);
}
