import { homedir } from "node:os";
import { dirname, resolve } from "node:path";

import type { McpServerConfig } from "@earendil-works/pi-coding-agent";
import {
  readScopedSections,
  readSettingsFile,
  type ScopedSection,
  type SettingsScope,
  type SettingsScopeOptions
} from "@pi-mono/libs/settings-file";
import { canonicalKeySchema } from "@pi-mono/libs/tui/keybindings";
import { modelReferenceSchema } from "@pi-mono/utils/model-reference";
import { expandHomePath } from "@pi-mono/utils/paths";
import { MODEL_THINKING_LEVELS } from "@pi-mono/utils/thinking-levels";
import { z } from "zod";

import { profileNameSchema } from "./notice.ts";
import {
  CLEAR,
  MAX_MERGED_PRESETS,
  MAX_PRESETS,
  mcpNamespace,
  presetNameSchema,
  presetRefsProblem
} from "./presets.ts";

const SETTINGS_KEY = "ext.pi-profiles";
const DEFAULT_SHORTCUT = "alt+i";

const MAX_PROFILES = 100;
const MAX_DESCRIPTION_LENGTH = 1024;
const MAX_PROMPTS = 32;
const MAX_TOOLS = 256;
const MAX_TOOL_NAME_LENGTH = 256;
const MAX_SERVERS = 32;

const toolNameSchema = z.string().min(1).max(MAX_TOOL_NAME_LENGTH);
const toolListSchema = z.array(toolNameSchema).max(MAX_TOOLS);

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const mcpServersSchema = z.custom<Record<string, McpServerConfig>>((value) => {
  if (!isObject(value)) return false;
  const servers: unknown[] = Object.values(value);

  return servers.length <= MAX_SERVERS && servers.every(isObject);
});

const presetSchema = z.strictObject({
  description: z.string().max(MAX_DESCRIPTION_LENGTH).optional(),
  mcpServers: mcpServersSchema.refine((servers) => Object.keys(servers).length > 0)
});

const presetsSchema = z.custom<object>(
  (value) => isObject(value) && Object.keys(value).length <= MAX_PRESETS
);

const profileSchema = z.strictObject({
  name: profileNameSchema,
  description: z.string().max(MAX_DESCRIPTION_LENGTH),
  model: modelReferenceSchema.optional(),
  thinking: z.enum(MODEL_THINKING_LEVELS).optional(),
  appendSystemPrompts: z.array(z.string().min(1)).max(MAX_PROMPTS).optional(),
  tools: z
    .strictObject({
      allow: toolListSchema.optional(),
      deny: toolListSchema.optional(),
      defer: z
        .array(z.union([toolNameSchema, toolListSchema.min(1)]))
        .max(MAX_TOOLS)
        .optional()
    })
    .optional(),
  mcpServers: mcpServersSchema.optional(),
  mcpPresets: z.array(presetNameSchema).max(MAX_MERGED_PRESETS).optional()
});

const sectionSchema = z.looseObject({
  profiles: z.array(z.unknown()).max(MAX_PROFILES).optional(),
  mcpPresets: presetsSchema.optional(),
  defaultProfile: z.string().optional(),
  shortcut: canonicalKeySchema.optional()
});

export type Profile = Omit<z.output<typeof profileSchema>, "appendSystemPrompts"> & {
  prompts: string[];
  scope: SettingsScope;
};

export type McpPreset = {
  name: string;
  description: string | undefined;
  mcpServers: Record<string, McpServerConfig>;
  scope: SettingsScope;
};

function readPrompts(paths: readonly string[], settingsPath: string): string[] | number {
  const texts: string[] = [];

  for (const [index, path] of paths.entries()) {
    let text: string | undefined;

    try {
      text = readSettingsFile(resolve(dirname(settingsPath), expandHomePath(path, homedir())));
    } catch {}

    if (text === undefined) return index;
    if (text.trim()) texts.push(text.trim());
  }

  return texts;
}

type Shortcut = z.output<typeof canonicalKeySchema>;

export type ProfileConfig = {
  profiles: Profile[];
  defaultProfile: Profile | undefined;
  shortcut: Shortcut;
  mcpPresets: McpPreset[];
  warnings: string[];
};

type Section = {
  path: string;
  profiles: {
    index: number;
    profile: Omit<Profile, "prompts">;
    appendSystemPrompts: string[];
  }[];
  mcpPresets: McpPreset[];
  defaultProfile: unknown;
  shortcut: Shortcut | undefined;
  warnings: string[];
};

function readSection(scoped: ScopedSection): Section {
  const section: Section = {
    path: scoped.path,
    profiles: [],
    mcpPresets: [],
    defaultProfile: undefined,
    shortcut: undefined,
    warnings: []
  };

  if (scoped.status === "unreadable") {
    section.warnings.push("settings.json could not be read; its profiles were ignored");

    return section;
  }

  if (scoped.value === undefined) return section;
  const parsed = z.record(z.string(), z.unknown()).safeParse(scoped.value);

  if (!parsed.success) {
    section.warnings.push(`${SETTINGS_KEY} is not an object and was ignored`);

    return section;
  }

  const fields = sectionSchema.shape;
  const known = new Set(Object.keys(fields));

  if (Object.keys(parsed.data).some((key) => !known.has(key)))
    section.warnings.push(`${SETTINGS_KEY} has unknown fields; they were ignored`);

  const profiles = fields.profiles.safeParse(parsed.data.profiles);
  if (!profiles.success)
    section.warnings.push(
      `profiles is invalid; expected an array of at most ${MAX_PROFILES} profiles`
    );

  for (const [index, rawProfile] of (profiles.data ?? []).entries()) {
    const profile = profileSchema.safeParse(rawProfile);

    if (!profile.success) {
      section.warnings.push(`profiles[${index}] skipped: invalid profile; check its fields`);
    } else if (profile.data.name === CLEAR) {
      section.warnings.push(`profiles[${index}] skipped: the name ${CLEAR} is reserved`);
    } else if (
      scoped.scope === "project" &&
      Object.values(profile.data.mcpServers ?? {}).some((server) => "auth" in server)
    ) {
      section.warnings.push(
        `profiles[${index}] skipped: an MCP server uses auth, which only global profiles can use`
      );
    } else {
      const { appendSystemPrompts = [], ...rest } = profile.data;
      section.profiles.push({
        index,
        profile: { ...rest, scope: scoped.scope },
        appendSystemPrompts
      });
    }
  }

  const presets = fields.mcpPresets.safeParse(parsed.data.mcpPresets);
  if (presets.success)
    section.mcpPresets = readPresets(presets.data, scoped.scope, section.warnings);
  else
    section.warnings.push(
      `mcpPresets is invalid; expected an object of at most ${MAX_PRESETS} presets`
    );

  const shortcut = fields.shortcut.safeParse(parsed.data.shortcut);
  if (shortcut.success) section.shortcut = shortcut.data;
  else section.warnings.push("shortcut is invalid and was ignored");

  section.defaultProfile = parsed.data.defaultProfile;

  return section;
}

function readPresets(
  value: object | undefined,
  scope: SettingsScope,
  warnings: string[]
): McpPreset[] {
  const presets: McpPreset[] = [];

  for (const [index, [name, rawPreset]] of Object.entries(value ?? {}).entries()) {
    const label = `mcpPresets entry ${index + 1} skipped`;
    const preset = presetSchema.safeParse(rawPreset);

    if (!presetNameSchema.safeParse(name).success) {
      warnings.push(
        `${label}: invalid name; use up to 64 characters without spaces, control characters, or commas`
      );
    } else if (name === CLEAR) {
      warnings.push(`${label}: the name ${CLEAR} is reserved`);
    } else if (!preset.success) {
      warnings.push(
        `${label}: invalid preset; expected mcpServers (1 to ${MAX_SERVERS} servers) and an optional description`
      );
    } else if (
      scope === "project" &&
      Object.values(preset.data.mcpServers).some((server) => "auth" in server)
    ) {
      warnings.push(`${label}: an MCP server uses auth, which only global presets can use`);
    } else if (
      new Set(Object.keys(preset.data.mcpServers).map(mcpNamespace)).size !==
      Object.keys(preset.data.mcpServers).length
    ) {
      warnings.push(`${label}: two MCP server names differ only in - and _`);
    } else {
      presets.push({
        name,
        description: preset.data.description,
        mcpServers: preset.data.mcpServers,
        scope
      });
    }
  }

  return presets;
}

function validProfiles(section: Section, presets: readonly McpPreset[]): Profile[] {
  const valid = new Map<string, Profile>();

  for (const { index, profile, appendSystemPrompts } of section.profiles) {
    const problem = valid.has(profile.name)
      ? "duplicate name"
      : presetRefsProblem(profile, presets);

    if (problem) {
      section.warnings.push(`profiles[${index}] skipped: ${problem}`);
      continue;
    }

    const prompts = readPrompts(appendSystemPrompts, section.path);
    if (typeof prompts === "number")
      section.warnings.push(
        `profiles[${index}] skipped: appendSystemPrompts[${prompts}] could not be read`
      );
    else valid.set(profile.name, { ...profile, prompts });
  }

  return [...valid.values()];
}

export function loadProfiles(options: SettingsScopeOptions): ProfileConfig {
  const [globalSettings, projectSettings] = readScopedSections(options, SETTINGS_KEY);
  const global = readSection(globalSettings);
  const project = projectSettings && readSection(projectSettings);
  const presetsByName = new Map(global.mcpPresets.map((preset) => [preset.name, preset]));
  for (const preset of project?.mcpPresets ?? []) presetsByName.set(preset.name, preset);
  const mcpPresets = [...presetsByName.values()];
  const byName = new Map(
    validProfiles(global, mcpPresets).map((profile) => [profile.name, profile])
  );
  for (const profile of project ? validProfiles(project, mcpPresets) : [])
    byName.set(profile.name, profile);
  const profiles = [...byName.values()];

  const defaultScope = project?.defaultProfile === undefined ? "global" : "project";
  const defaultName = (defaultScope === "project" ? project : global)?.defaultProfile;
  const defaultProfile = profiles.find(({ name }) => name === defaultName);
  const warnings = [
    ...global.warnings.map((warning) => `global ${warning}`),
    ...(project?.warnings ?? []).map((warning) => `project ${warning}`)
  ];
  if (defaultName !== undefined && !defaultProfile)
    warnings.push(
      `${defaultScope} defaultProfile names no valid profile; no profile applies by default`
    );

  return {
    profiles,
    defaultProfile,
    shortcut: project?.shortcut ?? global.shortcut ?? DEFAULT_SHORTCUT,
    mcpPresets,
    warnings
  };
}
