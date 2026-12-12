import { homedir } from "node:os";
import path, { join } from "node:path";

import { CONFIG_DIR_NAME, getAgentDir } from "@earendil-works/pi-coding-agent";
import { expandHomePath, windowsDrivePath } from "@pi-mono/utils/paths";
import type { z } from "zod";

import { compactDisplayText } from "../tui/terminal-text/index.ts";
import { readSettingsRecord } from "./transaction.ts";

export type SettingsScope = "global" | "project";

export type SettingsScopeOptions = { agentDir?: string | undefined } & (
  | { cwd: string; projectTrusted: boolean }
  | { cwd?: never; projectTrusted?: never }
);

export type SettingsSource<Value> = { path: string; value: Value };

type ScopedSettings<Value> = Partial<Record<SettingsScope, SettingsSource<Value>>> & {
  warnings: string[];
};

export function settingsPaths(
  cwd: string,
  agentDir = getAgentDir()
): Record<SettingsScope, string> {
  return {
    global: join(agentDir, "settings.json"),
    project: join(cwd, CONFIG_DIR_NAME, "settings.json")
  };
}

export function resolveSettingsPath(
  entry: string,
  settingsFile: string,
  paths: typeof path.win32 = path
): string {
  const value = paths.sep === "\\" ? windowsDrivePath(entry) : entry;

  return paths.resolve(paths.dirname(settingsFile), expandHomePath(value, homedir()));
}

function problems(error: z.ZodError): string {
  const found = error.issues.map(({ code, path: [field] }) => {
    if (code === "unrecognized_keys")
      return field === undefined ? "unknown fields" : `unknown fields in ${String(field)}`;

    return field === undefined ? "expected an object" : `invalid ${String(field)}`;
  });

  return [...new Set(found)].join(", ");
}

export function loadScopedSettings<Value>(
  key: string,
  schema: z.ZodType<Value>,
  options: SettingsScopeOptions
): ScopedSettings<Value> {
  const agentDir = options.agentDir ?? getAgentDir();
  const files: [SettingsScope, string][] = [["global", join(agentDir, "settings.json")]];
  if (options.cwd !== undefined && options.projectTrusted)
    files.push(["project", settingsPaths(options.cwd, agentDir).project]);
  const settings: ScopedSettings<Value> = { warnings: [] };

  for (const [scope, file] of files) {
    const label = compactDisplayText(file);
    let section: unknown;

    try {
      section = readSettingsRecord(file)[key];
    } catch {
      settings.warnings.push(
        `${label} could not be read, so its ${key} section is ignored. Check access, JSON syntax, and the 1 MiB limit, then run /reload.`
      );
      continue;
    }

    if (section === undefined) continue;
    const parsed = schema.safeParse(section);
    if (parsed.success) settings[scope] = { path: file, value: parsed.data };
    else
      settings.warnings.push(
        `${key} in ${label} is ignored: ${problems(parsed.error)}. Fix it, then run /reload.`
      );
  }

  return settings;
}
