import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { SettingsScope } from "@pi-mono/libs/settings-file";

import { loadDisplaySettings, type DisplaySettings } from "../settings.ts";
import { record } from "../values.ts";

export function displaySettings(session: AgentSession): DisplaySettings {
  const manager = session.settingsManager;
  const paths = record(record(manager).settingsPaths);
  const path = (scope: SettingsScope) =>
    typeof paths[scope] === "string" ? paths[scope] : `${scope} Pi settings`;

  return loadDisplaySettings([
    { path: path("global"), settings: manager.getGlobalSettings() },
    ...(manager.isProjectTrusted()
      ? [{ path: path("project"), settings: manager.getProjectSettings() }]
      : [])
  ]);
}
