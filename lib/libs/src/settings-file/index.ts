export { readSettingsFile } from "./read.ts";

export {
  readScopedSections,
  settingsPaths,
  type ScopedSection,
  type SettingsScope,
  type SettingsScopeOptions
} from "./scopes.ts";

export { settingsSection, type SettingsSection, type SettingsSectionValues } from "./section.ts";

export { readSettingsRecord } from "./transaction.ts";
