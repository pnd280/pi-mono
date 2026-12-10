import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { fuzzyFilter } from "@earendil-works/pi-tui";
import { openBrowser, type BrowserOptions } from "@pi-mono/libs/tui/open-browser";
import { compactDisplayText, displayText } from "@pi-mono/libs/tui/terminal-text";
import { errorMessage } from "@pi-mono/utils/errors";

import { overriddenServers, presetConflict, presetSummary } from "./presets.ts";
import type { McpPreset, Profile } from "./settings.ts";

export type ProfileChoice = {
  name: string;
  profile: Profile | undefined;
  current: boolean;
  modelAvailable: boolean;
};

function list(names: readonly string[] | undefined, absent: string): string {
  if (names === undefined) return absent;

  return names.length > 0 ? names.join(", ") : "none";
}

function profileDetails({ name, current, profile, modelAvailable }: ProfileChoice): string {
  const identity = `Profile: ${name}${current ? " (current)" : ""}`;
  if (!profile)
    return [
      identity,
      "Stops the current profile's MCP servers and adds no system prompts. The model, thinking level, and active MCP presets stay."
    ].join("\n");

  const model = profile.model
    ? `${profile.model}${modelAvailable ? "" : " (unknown or no credentials, so the profile cannot apply)"}`
    : "unchanged";
  const thinking =
    profile.thinking ??
    (profile.model ? "not set; a model change applies Pi's setting" : "unchanged");

  return [
    identity,
    `Model: ${model}`,
    `Thinking: ${thinking}`,
    `MCP servers: ${list(profile.mcpServers && Object.keys(profile.mcpServers), "none")}`,
    `MCP presets: ${
      profile.mcpPresets?.length === 0
        ? "none; a switch turns off the active presets"
        : list(profile.mcpPresets, "unchanged")
    }`,
    "",
    profile.prompts.length > 0 ? "Appended system prompts:" : "Appended system prompts: none",
    ...profile.prompts.flatMap((prompt, index) => (index === 0 ? [prompt] : ["", prompt]))
  ].join("\n");
}

type MenuOptions = {
  ui: ExtensionContext["ui"];
  signal: AbortSignal;
  choices: readonly ProfileChoice[];
  onSwitch(this: void, profile: Profile | undefined): Promise<void>;
};

type PresetMenuOptions = {
  ui: ExtensionContext["ui"];
  signal: AbortSignal;
  presets: readonly McpPreset[];
  state(this: void): { active: readonly McpPreset[]; profile: Profile | undefined };
  onToggle(this: void, preset: McpPreset): void;
};

function presetDetails(
  preset: McpPreset,
  { active, profile }: ReturnType<PresetMenuOptions["state"]>
): string {
  const on = active.includes(preset);
  const conflict = on ? undefined : presetConflict(preset, active);
  const overridden = overriddenServers([preset], profile?.mcpServers);

  return [
    `MCP preset: ${preset.name}`,
    `State: ${on ? "on" : "off"}`,
    conflict &&
      `Cannot turn on: its server ${conflict.server} clashes with server ${conflict.other} of active preset ${conflict.preset.name}.`,
    profile && overridden.length > 0
      ? `${on ? "Replaces" : "Would replace"} servers of profile ${profile.name}: ${overridden.join(", ")}`
      : undefined,
    `Scope: ${preset.scope}`,
    `MCP servers: ${Object.keys(preset.mcpServers).join(", ")}`,
    preset.description === undefined ? undefined : `Description: ${preset.description}`
  ]
    .filter((line) => line !== undefined)
    .join("\n");
}

export async function openPresetMenu({
  ui,
  signal,
  presets,
  state,
  onToggle
}: PresetMenuOptions): Promise<void> {
  const browser: BrowserOptions<McpPreset> = {
    sections: [
      {
        id: "presets",
        label: "MCP presets",
        load: async () => ({ items: [...presets] }),
        confirm: {
          label: "toggle",
          run: (preset) => {
            onToggle(preset);

            return false;
          }
        }
      }
    ],
    initialSection: "presets",
    key: (preset) => preset.name,
    search: async (items, query, current) =>
      current()
        ? fuzzyFilter(items, query, (preset) => `${preset.name} ${presetSummary(preset)}`)
        : [],
    format: (items) => {
      const { active } = state();

      return {
        items: items.map((preset) => ({
          value: preset.name,
          label: compactDisplayText(`[${active.includes(preset) ? "x" : " "}] ${preset.name}`),
          description: compactDisplayText(presetSummary(preset))
        }))
      };
    },
    details: (preset) => displayText(presetDetails(preset, state())),
    preview: (preset) => ({ text: displayText(presetDetails(preset, state())) })
  };

  await browse(ui, signal, browser);
}

export async function openMenu({ ui, signal, choices, onSwitch }: MenuOptions): Promise<void> {
  let chosen: ProfileChoice | undefined;
  const browser: BrowserOptions<ProfileChoice> = {
    sections: [
      {
        id: "profiles",
        label: "Profiles",
        load: async () => ({ items: [...choices] }),
        confirm: {
          label: "switch",
          run: (choice) => {
            chosen = choice;

            return true;
          }
        }
      }
    ],
    initialSection: "profiles",
    key: (choice) => choice.name,
    search: async (items, query, current) =>
      current()
        ? fuzzyFilter(
            items,
            query,
            (choice) => `${choice.name} ${choice.profile?.description ?? "No profile"}`
          )
        : [],
    format: (items) => ({
      items: items.map((choice) => ({
        value: choice.name,
        label: compactDisplayText(`${choice.name}${choice.current ? " (current)" : ""}`),
        description: compactDisplayText(choice.profile?.description ?? "No profile")
      }))
    }),
    details: (choice) => displayText(profileDetails(choice)),
    preview: (choice) => ({ text: displayText(profileDetails(choice)) })
  };

  await browse(ui, signal, browser, () =>
    chosen && !signal.aborted ? onSwitch(chosen.profile) : undefined
  );
}

function browse<T>(
  ui: ExtensionContext["ui"],
  signal: AbortSignal,
  browser: BrowserOptions<T>,
  afterClose?: () => Promise<void> | undefined
): Promise<void> {
  return openBrowser({
    ui,
    signal,
    browser,
    onError: (error) => ui.notify(displayText(errorMessage(error)), "error"),
    onInputRoutingUnavailable: () =>
      ui.notify(
        "Fullscreen input routing is unavailable. Use regular mode if controls do not respond.",
        "warning"
      ),
    ...(afterClose && { afterClose })
  });
}
