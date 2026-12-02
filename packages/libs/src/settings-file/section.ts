import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { z } from "zod";

import { compactDisplayText } from "../tui/terminal-text/index.ts";
import {
  readScopedSections,
  settingsPaths,
  type SettingsScope,
  type SettingsScopeOptions
} from "./scopes.ts";
import { isSettingsRecord, replaceSettingsField } from "./transaction.ts";

type SettingsSectionOptions<Value> = SettingsScopeOptions & {
  key: string;
  field: string;
  schema: z.ZodType<Value>;
  invalidValue: string;
  loadWarning(path: string): string;
};

export type SettingsSectionValues<Value> = Record<SettingsScope, Value | undefined> & {
  warnings: string[];
};

export type SettingsSection<Value> = {
  readonly paths: Record<SettingsScope, string>;
  readonly projectTrusted: boolean;
  load(): SettingsSectionValues<Value>;
  save(scope: SettingsScope, value: Readonly<Value>): void;
};

export function settingsSection<Value>(
  options: SettingsSectionOptions<Value>
): SettingsSection<Value> {
  const { key, field, schema, projectTrusted } = options;
  const scopes = { cwd: options.cwd, projectTrusted, agentDir: options.agentDir ?? getAgentDir() };
  const paths = settingsPaths(scopes);

  return {
    paths,
    projectTrusted,

    load() {
      const values: SettingsSectionValues<Value> = {
        global: undefined,
        project: undefined,
        warnings: []
      };

      for (const scoped of readScopedSections(scopes, key)) {
        if (scoped.status === "read" && scoped.value === undefined) continue;
        const record =
          scoped.status === "read" && isSettingsRecord(scoped.value) ? scoped.value : undefined;
        if (record && record[field] === undefined) continue;
        const parsed = record ? schema.safeParse(record[field]) : undefined;
        if (parsed?.success) values[scoped.scope] = parsed.data;
        else values.warnings.push(options.loadWarning(compactDisplayText(scoped.path)));
      }

      return values;
    },

    save(scope, value) {
      if (scope === "project" && !projectTrusted)
        throw new Error("Trust this project before saving project settings.");
      const parsed = schema.safeParse(value);
      if (!parsed.success) throw new Error(options.invalidValue);
      const path = paths[scope];

      try {
        replaceSettingsField(path, { key, field, value: parsed.data });
      } catch {
        throw new Error(`Check access, JSON, size and locks.\nFile: ${compactDisplayText(path)}`);
      }
    }
  };
}
