import {
  loadScopedSettings,
  replaceSettingsField,
  settingsPaths,
  type SettingsScope
} from "@pi-mono/libs/settings-file";
import { compactDisplayText } from "@pi-mono/libs/tui/terminal-text";
import { z } from "zod";

import { layoutSchema, type Layout } from "./layout.ts";

const SETTINGS_KEY = "ext.pi-editor-widgets";
const sectionSchema = z.looseObject({ layout: layoutSchema.optional() });

export type Preferences = Record<SettingsScope, Layout | undefined> & { warnings: string[] };

export type WidgetSettings = {
  readonly paths: Record<SettingsScope, string>;
  readonly projectTrusted: boolean;
  load(): Preferences;
  save(scope: SettingsScope, layout: Readonly<Layout>): void;
};

export function widgetSettings(options: {
  cwd: string;
  projectTrusted: boolean;
  agentDir?: string;
}): WidgetSettings {
  const paths = settingsPaths(options.cwd, options.agentDir);

  return {
    paths,
    projectTrusted: options.projectTrusted,

    load() {
      const { global, project, warnings } = loadScopedSettings(
        SETTINGS_KEY,
        sectionSchema,
        options
      );

      return { global: global?.value.layout, project: project?.value.layout, warnings };
    },

    save(scope, layout) {
      if (scope === "project" && !options.projectTrusted)
        throw new Error("Trust this project before saving project settings.");
      const parsed = layoutSchema.safeParse(layout);
      if (!parsed.success) throw new Error("Cannot save this layout: too many or invalid entries.");

      try {
        replaceSettingsField(paths[scope], {
          key: SETTINGS_KEY,
          field: "layout",
          value: parsed.data
        });
      } catch (cause) {
        throw new Error(
          `Check access, JSON, size and locks.\nFile: ${compactDisplayText(paths[scope])}`,
          { cause }
        );
      }
    }
  };
}
