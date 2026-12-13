import type { ExtensionAPI, McpServerConfig, SessionEntry } from "@earendil-works/pi-coding-agent";
import { z } from "zod";

import { profileNameSchema } from "./notice.ts";
import type { McpPreset, Profile } from "./settings.ts";

export const MAX_PRESETS = 100;

export const MAX_MERGED_PRESETS = MAX_PRESETS * 2;

export const presetNameSchema = profileNameSchema.regex(/^[^,]+$/u);

const PRESETS_ENTRY = "pi-profiles.mcp-presets";

export const CLEAR = "clear";

const presetsEntrySchema = z.strictObject({
  presets: z
    .array(z.strictObject({ name: presetNameSchema, scope: z.enum(["global", "project"]) }))
    .max(MAX_MERGED_PRESETS)
});

type PresetRef = z.output<typeof presetsEntrySchema>["presets"][number];

const mcpNamespace = (name: string) => name.replace(/-/g, "_");

export function presetServersProblem(
  servers: Readonly<Record<string, McpServerConfig>>
): string | undefined {
  const names = Object.keys(servers);

  return new Set(names.map(mcpNamespace)).size === names.length
    ? undefined
    : "two MCP server names differ only in - and _";
}

export function presetConflict(
  preset: McpPreset,
  presets: readonly McpPreset[]
): { server: string; other: string; preset: McpPreset } | undefined {
  for (const other of presets) {
    if (other === preset) continue;
    const names = new Map(Object.keys(other.mcpServers).map((name) => [mcpNamespace(name), name]));

    for (const server of Object.keys(preset.mcpServers)) {
      const clash = names.get(mcpNamespace(server));
      if (clash !== undefined) return { server, other: clash, preset: other };
    }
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
  const resolved = namedPresets(profile.mcpPresets ?? [], presets);
  if (resolved === "twice") return "mcpPresets lists a preset twice";
  if (resolved === "missing") return "mcpPresets names a preset that is not configured";
  if (resolved.some((preset) => presetConflict(preset, resolved)))
    return "two of its MCP presets define servers whose names differ at most in - and _";
  if (overriddenServers(resolved, profile.mcpServers).length > 0)
    return "an MCP preset defines a server whose name differs from one in mcpServers at most in - and _";

  return undefined;
}

function namedPresets(
  names: readonly string[],
  presets: readonly McpPreset[]
): McpPreset[] | "twice" | "missing" {
  if (new Set(names).size !== names.length) return "twice";
  const listed = names.map((name) => presets.find((preset) => preset.name === name));

  return listed.every((preset) => preset !== undefined) ? listed : "missing";
}

export const presetSummary = (preset: McpPreset) =>
  preset.description ?? `Servers: ${Object.keys(preset.mcpServers).join(", ")}`;

const inDeclarationOrder = (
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

function effectiveServers(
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
  profileServers: Readonly<Record<string, McpServerConfig>> | undefined,
  presets: readonly McpPreset[]
): { unregister: string[]; register: [string, McpServerConfig][] } {
  const target = effectiveServers(profileServers, presets);

  const kept = (name: string) => {
    const config = registered.get(name);

    return config !== undefined && JSON.stringify(config) === JSON.stringify(target.get(name));
  };

  return {
    unregister: [...registered.keys()].filter((name) => !kept(name)),
    register: [...target].filter(([name]) => !kept(name))
  };
}

export function togglePreset(
  preset: McpPreset,
  active: readonly McpPreset[],
  presets: readonly McpPreset[]
) {
  if (active.includes(preset))
    return { active: active.filter((other) => other !== preset), enabled: false };
  const conflict = presetConflict(preset, active);

  return conflict
    ? { conflict }
    : { active: inDeclarationOrder([...active, preset], presets), enabled: true };
}

export function appendPresetsEntry(
  pi: Pick<ExtensionAPI, "appendEntry">,
  active: readonly McpPreset[]
): void {
  pi.appendEntry<z.input<typeof presetsEntrySchema>>(PRESETS_ENTRY, {
    presets: active.map(({ name, scope }) => ({ name, scope }))
  });
}

function latestPresets(branch: readonly SessionEntry[]): PresetRef[] | undefined {
  for (let index = branch.length - 1; index >= 0; index--) {
    const entry = branch[index];
    if (entry?.type !== "custom" || entry.customType !== PRESETS_ENTRY) continue;
    const parsed = presetsEntrySchema.safeParse(entry.data);
    if (parsed.success) return parsed.data.presets;
  }

  return undefined;
}

export function restorePresets(
  branch: readonly SessionEntry[],
  presets: readonly McpPreset[]
): { active: McpPreset[]; saved: boolean; warnings: string[] } {
  const saved = latestPresets(branch);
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

  return { active, saved: saved !== undefined, warnings };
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
  const listed = namedPresets(names, presets);
  if (listed === "twice") return { error: "a preset is listed twice" };
  if (listed === "missing") return { error: "an entry names no configured preset" };
  const chosen = inDeclarationOrder(listed, presets);

  for (const preset of chosen) {
    const conflict = presetConflict(preset, chosen);
    if (conflict)
      return {
        error: `presets ${conflict.preset.name} and ${preset.name} define servers ${conflict.other} and ${conflict.server}, whose names differ at most in - and _`
      };
  }

  return { presets: chosen };
}
