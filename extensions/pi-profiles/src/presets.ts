import type { McpServerConfig, SessionEntry } from "@earendil-works/pi-coding-agent";
import { z } from "zod";

import { profileNameSchema } from "./notice.ts";
import type { McpPreset, Profile } from "./settings.ts";

export const MAX_PRESETS = 100;

export const MAX_MERGED_PRESETS = MAX_PRESETS * 2;

export const presetNameSchema = profileNameSchema.regex(/^[^,]+$/u);

export const PRESETS_ENTRY = "pi-profiles.mcp-presets";

export const CLEAR = "clear";

const presetsEntrySchema = z.strictObject({
  presets: z
    .array(z.strictObject({ name: presetNameSchema, scope: z.enum(["global", "project"]) }))
    .max(MAX_MERGED_PRESETS)
});

export type PresetsEntry = z.output<typeof presetsEntrySchema>;

type PresetRef = PresetsEntry["presets"][number];

export const mcpNamespace = (name: string) => name.replace(/-/g, "_");

type ServerClash = { server: string; other: string };

function serverClash(
  servers: Readonly<Record<string, McpServerConfig>>,
  others: Readonly<Record<string, McpServerConfig>>
): ServerClash | undefined {
  const names = new Map(Object.keys(others).map((name) => [mcpNamespace(name), name]));

  for (const server of Object.keys(servers)) {
    const other = names.get(mcpNamespace(server));
    if (other !== undefined) return { server, other };
  }

  return undefined;
}

export type PresetConflict = ServerClash & { preset: McpPreset };

export function presetConflict(
  preset: McpPreset,
  presets: readonly McpPreset[]
): PresetConflict | undefined {
  for (const other of presets) {
    if (other === preset) continue;
    const clash = serverClash(preset.mcpServers, other.mcpServers);
    if (clash) return { ...clash, preset: other };
  }

  return undefined;
}

export function overriddenServers(
  presets: readonly McpPreset[],
  servers: Readonly<Record<string, McpServerConfig>> | undefined
): string[] {
  const namespaces = new Set(
    presets.flatMap((preset) => Object.keys(preset.mcpServers)).map(mcpNamespace)
  );

  return Object.keys(servers ?? {}).filter((name) => namespaces.has(mcpNamespace(name)));
}

export function presetRefsProblem(
  profile: Pick<Profile, "mcpPresets" | "mcpServers">,
  presets: readonly McpPreset[]
): string | undefined {
  const names = profile.mcpPresets ?? [];
  if (new Set(names).size !== names.length) return "mcpPresets lists a preset twice";
  const listed = names.map((name) => presets.find((preset) => preset.name === name));
  if (listed.some((preset) => preset === undefined))
    return "mcpPresets names a preset that is not configured";
  const resolved = listed.filter((preset) => preset !== undefined);
  if (resolved.some((preset) => presetConflict(preset, resolved)))
    return "two of its MCP presets define servers whose names differ at most in - and _";
  if (overriddenServers(resolved, profile.mcpServers).length > 0)
    return "an MCP preset defines a server whose name differs from one in mcpServers at most in - and _";

  return undefined;
}

export const presetSummary = (preset: McpPreset) =>
  preset.description ?? `Servers: ${Object.keys(preset.mcpServers).join(", ")}`;

export const inDeclarationOrder = (
  chosen: readonly McpPreset[],
  presets: readonly McpPreset[]
): McpPreset[] => presets.filter((preset) => chosen.includes(preset));

export function profilePresets(
  profile: Profile | undefined,
  presets: readonly McpPreset[]
): McpPreset[] | undefined {
  const names = profile?.mcpPresets;

  return names && presets.filter((preset) => names.includes(preset.name));
}

export function effectiveServers(
  profileServers: Readonly<Record<string, McpServerConfig>> | undefined,
  presets: readonly McpPreset[]
): Map<string, McpServerConfig> {
  const replaced = new Set(overriddenServers(presets, profileServers));
  const servers = new Map(
    Object.entries(profileServers ?? {}).filter(([name]) => !replaced.has(name))
  );
  for (const preset of presets)
    for (const [name, config] of Object.entries(preset.mcpServers)) servers.set(name, config);

  return servers;
}

export function planServers(
  registered: ReadonlyMap<string, McpServerConfig>,
  target: ReadonlyMap<string, McpServerConfig>
): { unregister: string[]; register: [string, McpServerConfig][] } {
  const kept = (name: string) => {
    const config = registered.get(name);

    return config !== undefined && JSON.stringify(config) === JSON.stringify(target.get(name));
  };

  return {
    unregister: [...registered.keys()].filter((name) => !kept(name)),
    register: [...target].filter(([name]) => !kept(name))
  };
}

export type Toggle =
  | { active: McpPreset[]; enabled: boolean }
  | { conflict: PresetConflict; active?: undefined };

export function togglePreset(
  preset: McpPreset,
  active: readonly McpPreset[],
  presets: readonly McpPreset[]
): Toggle {
  if (active.includes(preset))
    return { active: active.filter((other) => other !== preset), enabled: false };
  const conflict = presetConflict(preset, active);

  return conflict
    ? { conflict }
    : { active: inDeclarationOrder([...active, preset], presets), enabled: true };
}

export const presetsEntry = (active: readonly McpPreset[]): PresetsEntry => ({
  presets: active.map(({ name, scope }) => ({ name, scope }))
});

export function latestPresets(branch: readonly SessionEntry[]): PresetRef[] | undefined {
  for (let index = branch.length - 1; index >= 0; index--) {
    const entry = branch[index];
    if (entry?.type !== "custom" || entry.customType !== PRESETS_ENTRY) continue;
    const parsed = presetsEntrySchema.safeParse(entry.data);
    if (parsed.success) return parsed.data.presets;
  }

  return undefined;
}

export function restorePresets(
  saved: readonly PresetRef[] | undefined,
  presets: readonly McpPreset[]
): { active: McpPreset[]; warnings: string[] } {
  const warnings: string[] = [];
  const found = presets.filter((preset) =>
    saved?.some(({ name, scope }) => name === preset.name && scope === preset.scope)
  );
  for (const { name, scope } of saved ?? [])
    if (!found.some((preset) => preset.name === name && preset.scope === scope))
      warnings.push(
        scope === "project"
          ? `saved project MCP preset ${name} is no longer configured or the project is untrusted; it stays off. Trust the project and restore it in project settings, or run /mcp-presets clear to drop it.`
          : `saved global MCP preset ${name} is no longer configured; it stays off. Restore it in global settings, or run /mcp-presets clear to drop it.`
      );

  const active: McpPreset[] = [];

  for (const preset of found) {
    const conflict = presetConflict(preset, active);
    if (conflict)
      warnings.push(
        `saved MCP preset ${preset.name} stays off: its server ${conflict.server} clashes with ${conflict.other} of preset ${conflict.preset.name}`
      );
    else active.push(preset);
  }

  return { active, warnings };
}

export function parsePresetsFlag(
  value: string,
  presets: readonly McpPreset[]
): { presets: McpPreset[] } | { error: string } {
  const names = value.split(",").map((name) => name.trim());
  if (names.includes("")) return { error: "an entry is empty" };
  if (names.includes(CLEAR))
    return names.length === 1
      ? { presets: [] }
      : { error: `${CLEAR} cannot be combined with presets` };
  if (new Set(names).size !== names.length) return { error: "a preset is listed twice" };

  const listed = names.map((name) => presets.find((preset) => preset.name === name));
  if (listed.some((preset) => preset === undefined))
    return { error: "an entry names no configured preset" };
  const chosen = inDeclarationOrder(
    listed.filter((preset) => preset !== undefined),
    presets
  );

  for (const preset of chosen) {
    const conflict = presetConflict(preset, chosen);
    if (conflict)
      return {
        error: `presets ${conflict.preset.name} and ${preset.name} define servers ${conflict.other} and ${conflict.server}, whose names differ at most in - and _`
      };
  }

  return { presets: chosen };
}
