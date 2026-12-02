import {
  createToolSearchExtension,
  CustomEditor,
  type ExtensionAPI,
  type ExtensionContext,
  type McpServerConfig,
  type SessionStartEvent,
  type ToolInfo
} from "@earendil-works/pi-coding-agent";
import type { AutocompleteItem } from "@earendil-works/pi-tui";
import { lazyImport } from "@pi-mono/libs/lazy-import";
import { joinLifecycle } from "@pi-mono/libs/lifecycle";
import { joinPromptParts } from "@pi-mono/libs/prompt-parts";
import { compactDisplayText, displayText } from "@pi-mono/libs/tui/terminal-text";
import { errorMessage } from "@pi-mono/utils/errors";
import { findModelReference } from "@pi-mono/utils/model-reference";

import { labelBorder } from "./editor-label.ts";
import type { MenuData } from "./menu.ts";
import {
  CLEAR,
  effectiveServers,
  latestPresets,
  parsePresetsFlag,
  planServers,
  PRESETS_ENTRY,
  presetsEntry,
  presetSummary,
  profilePresets,
  restorePresets,
  togglePreset,
  type PresetsEntry
} from "./presets.ts";
import {
  enforcedTools,
  latestSelection,
  planRestore,
  planSwitch,
  profileNotice,
  reportTools,
  RUN_ENTRY,
  runRecord,
  searchableTools,
  selectedProfile,
  SELECTION_ENTRY,
  withGroups,
  type Rules,
  type Selection
} from "./selection.ts";
import { loadProfiles, type McpPreset, type Profile, type ProfileConfig } from "./settings.ts";

const ID = "pi-profiles";
const PRESETS_STATUS = "pi-profiles.mcp-presets";
const PROMPT_RANK = 200;
const STARTUP_RANK = 200;

const loadMenu = lazyImport(() => import("./menu.ts"));

type PresetPolicy = { kind: "profile" } | { kind: "keep" } | { kind: "set"; presets: McpPreset[] };

const PROFILE_PRESETS: PresetPolicy = { kind: "profile" };

function nameCompletions(
  prefix: string,
  choices: readonly { name: string; description: string }[]
): AutocompleteItem[] | null {
  const typed = prefix.trim();
  if (choices.some(({ name }) => name === typed)) return null;

  return choices
    .filter(({ name }) => name.startsWith(typed))
    .map(({ name, description }) => ({ value: name, label: name, description }));
}

function reportError(ctx: ExtensionContext, message: string): void {
  const text = displayText(message);
  if (ctx.hasUI) ctx.ui.notify(text, "error");
  else console.error(text);
}

export default async function profiles(pi: ExtensionAPI): Promise<void> {
  const prompt = joinPromptParts(pi, { id: ID });
  const lifecycle = joinLifecycle(pi, { id: ID });
  let config: ProfileConfig | undefined;
  let rules: Rules = { deferred: [], deny: [] };
  let searchReach: ToolInfo["reachesTools"];
  let session = new AbortController();
  let switching: Promise<void> | undefined;
  let treeSelection: Selection | undefined;
  const servers = new Map<string, McpServerConfig>();
  let presets: McpPreset[] = [];

  await createToolSearchExtension()({
    ...pi,
    getAllTools: () => searchableTools(pi.getAllTools(), rules),
    setActiveTools: (names) => pi.setActiveTools(withGroups(names, pi.getActiveTools(), rules)),
    registerTool: (tool) => {
      searchReach = tool.reachesTools;
      pi.registerTool(tool);
    }
  });

  pi.registerFlag("profile", {
    description: `Profile for this run, or ${CLEAR} for no profile`,
    type: "string"
  });

  pi.registerFlag("mcp-presets", {
    description: `MCP presets for this run (comma-separated), or ${CLEAR} for none`,
    type: "string"
  });

  const toolState = (ctx: ExtensionContext) => ({
    branch: ctx.sessionManager.getBranch(),
    active: pi.getActiveTools(),
    tools: pi.getAllTools(),
    searchReach
  });

  let label: string | undefined;
  let requestRender: (() => void) | undefined;

  const showLabel = (name: string | undefined) => {
    label = name === undefined ? undefined : compactDisplayText(name);
    requestRender?.();
  };

  function labelEditor(ctx: ExtensionContext): void {
    const previous = ctx.ui.getEditorComponent();
    ctx.ui.setEditorComponent((tui, theme, keybindings) => {
      const editor =
        previous?.(tui, theme, keybindings) ??
        new CustomEditor(tui, theme, keybindings, { embedWorkingStatus: true });
      const render = editor.render.bind(editor);

      editor.render = (width) => {
        const lines = render(width);
        const [top, ...rest] = lines;
        if (label === undefined || top === undefined) return lines;

        return [labelBorder(top, label, (text) => editor.borderColor?.(text) ?? text), ...rest];
      };

      requestRender = () => tui.requestRender();

      return editor;
    });
  }

  const currentSelection = (ctx: ExtensionContext) =>
    latestSelection(ctx.sessionManager.getBranch());
  const isCurrent = (choice: Profile | undefined, selection: Selection | undefined) =>
    choice ? selectedProfile(selection, [choice]) !== undefined : selection?.name === undefined;
  const findProfile = (name: string | undefined) =>
    config?.profiles.find((profile) => profile.name === name);
  const selected = (selection: Selection | undefined) =>
    selectedProfile(selection, config?.profiles ?? []);

  const choose = (name: string): { profile: Profile | undefined } | undefined => {
    if (name === CLEAR) return { profile: undefined };
    const profile = findProfile(name);

    return profile && { profile };
  };

  function profileModel(reference: string, ctx: ExtensionContext) {
    const model = findModelReference(ctx.modelRegistry, reference);

    return model && ctx.modelRegistry.hasConfiguredAuth(model) ? model : undefined;
  }

  function showPresets(active: McpPreset[], ctx: ExtensionContext): void {
    presets = active;
    if (ctx.mode !== "tui") return;
    const names = active.map(({ name }) => name).join(", ");
    ctx.ui.setStatus(
      PRESETS_STATUS,
      active.length > 0 ? ctx.ui.theme.fg("dim", compactDisplayText(`MCP: ${names}`)) : undefined
    );
  }

  function savePresets(active: McpPreset[], ctx: ExtensionContext): void {
    pi.appendEntry<PresetsEntry>(PRESETS_ENTRY, presetsEntry(active));
    showPresets(active, ctx);
  }

  function restorePresetsOf(
    ctx: ExtensionContext,
    saved = latestPresets(ctx.sessionManager.getBranch())
  ): string[] {
    const restored = restorePresets(saved, config?.mcpPresets ?? []);
    showPresets(restored.active, ctx);

    return restored.warnings;
  }

  function selectServers(profile: Profile | undefined, ctx: ExtensionContext): void {
    const plan = planServers(servers, effectiveServers(profile?.mcpServers, presets));

    for (const name of plan.unregister) {
      pi.unregisterMcpServer(name);
      servers.delete(name);
    }

    for (const [name, config] of plan.register) {
      try {
        pi.registerMcpServer(name, config);
        servers.set(name, config);
      } catch (error) {
        reportError(ctx, `pi-profiles: MCP server ${name} not registered: ${errorMessage(error)}`);
      }
    }
  }

  async function switchTo(
    profile: Profile | undefined,
    ctx: ExtensionContext,
    source = "",
    presetPolicy = PROFILE_PRESETS
  ): Promise<boolean> {
    if (session.signal.aborted) return false;

    if (!ctx.isIdle() || switching) {
      ctx.ui.notify(
        "Profiles cannot change while the agent runs or another switch is in progress",
        "warning"
      );

      return false;
    }

    let applied = false;
    switching = apply(profile, ctx, source, presetPolicy)
      .then((result) => {
        applied = result;
      })
      .finally(() => {
        switching = undefined;
      });
    prompt.hold(switching);
    await switching;

    return applied;
  }

  async function apply(
    profile: Profile | undefined,
    ctx: ExtensionContext,
    source: string,
    presetPolicy: PresetPolicy
  ): Promise<boolean> {
    if (profile?.model) {
      const model = profileModel(profile.model, ctx);
      const current = ctx.model?.provider === model?.provider && ctx.model?.id === model?.id;
      const usable =
        model !== undefined && (current || (await pi.setModel(model).catch(() => false)));

      if (!usable) {
        reportError(
          ctx,
          `${source}Profile ${profile.name} not applied: ${profile.model} is unavailable or has no credentials`
        );

        return false;
      }
    }

    if (profile?.thinking) pi.setThinkingLevel(profile.thinking);

    const plan = planSwitch(profile, toolState(ctx));
    pi.setActiveTools(plan.tools);
    const result = plan.settle(pi.getActiveTools());
    rules = result.rules;
    pi.appendEntry<Selection>(SELECTION_ENTRY, result.entry);
    let active: McpPreset[] | undefined;
    if (presetPolicy.kind === "set") active = presetPolicy.presets;
    else if (presetPolicy.kind === "profile")
      active = profilePresets(profile, config?.mcpPresets ?? []);
    if (active) savePresets(active, ctx);
    selectServers(profile, ctx);
    showLabel(profile?.name);
    const title = profile ? `Profile ${profile.name}` : "No profile";
    ctx.ui.notify(displayText(`${source}${title}: ${result.change}`), "info");

    return true;
  }

  function restoreTools(
    ctx: ExtensionContext,
    reload: boolean,
    previous?: Selection
  ): Selection | undefined {
    const plan = planRestore(toolState(ctx), {
      reload,
      previous,
      profiles: config?.profiles ?? [],
      messages: () => ctx.sessionManager.buildSessionProjection().messages
    });
    rules = plan.rules;
    showLabel(selected(plan.selection)?.name);
    if (plan.tools) pi.setActiveTools(plan.tools);

    return plan.selection;
  }

  function flagPresets(
    reason: SessionStartEvent["reason"],
    loaded: ProfileConfig,
    ctx: ExtensionContext
  ): McpPreset[] | undefined {
    const flag = pi.getFlag("mcp-presets");
    if (typeof flag !== "string") return undefined;
    const parsed = parsePresetsFlag(flag, loaded.mcpPresets);
    if ("presets" in parsed) return parsed.presets;
    if (reason === "startup")
      reportError(
        ctx,
        `--mcp-presets ignored: ${parsed.error}; use comma-separated preset names or ${CLEAR}`
      );

    return undefined;
  }

  function startTarget(
    reason: SessionStartEvent["reason"],
    selection: Selection | undefined,
    loaded: ProfileConfig,
    ctx: ExtensionContext
  ): { profile: Profile | undefined; source: string; replacesSaved: boolean } | undefined {
    const flag = pi.getFlag("profile");
    const requested = typeof flag === "string" ? choose(flag) : undefined;
    if (typeof flag === "string" && !requested && reason === "startup")
      reportError(ctx, `--profile names no configured profile; use a profile name or ${CLEAR}`);

    if (requested && (reason === "startup" || !selection))
      return { profile: requested.profile, source: "", replacesSaved: reason === "startup" };

    if (!selection) {
      return ctx.mode === "tui" && loaded.defaultProfile
        ? { profile: loaded.defaultProfile, source: "pi-profiles: ", replacesSaved: false }
        : undefined;
    }

    if (selection.name !== undefined && !selected(selection))
      ctx.ui.notify("pi-profiles: the selected profile is no longer configured", "warning");

    return undefined;
  }

  async function startProfile(
    reason: SessionStartEvent["reason"],
    loaded: ProfileConfig,
    ctx: ExtensionContext
  ): Promise<void> {
    const selection = restoreTools(ctx, reason === "reload");
    const saved = latestPresets(ctx.sessionManager.getBranch());
    const savedPresets = saved !== undefined;
    const presetWarnings = restorePresetsOf(ctx, saved);
    const target = startTarget(reason, selection, loaded, ctx);
    const flagged =
      reason === "startup" || !savedPresets ? flagPresets(reason, loaded, ctx) : undefined;

    let policy: PresetPolicy = PROFILE_PRESETS;
    if (flagged !== undefined) policy = { kind: "set", presets: flagged };
    else if (savedPresets && !target?.replacesSaved) policy = { kind: "keep" };
    const applied = target ? await switchTo(target.profile, ctx, target.source, policy) : false;
    if (!applied && flagged !== undefined) savePresets(flagged, ctx);
    const replaced =
      flagged !== undefined ||
      (applied && policy.kind === "profile" && target?.profile?.mcpPresets !== undefined);
    if (!replaced)
      for (const warning of presetWarnings) ctx.ui.notify(`pi-profiles: ${warning}`, "warning");

    if (!applied) selectServers(selected(selection), ctx);
  }

  lifecycle.onSessionStart((event, ctx, arrival) => {
    session = new AbortController();
    const loaded = loadProfiles({ cwd: ctx.cwd, projectTrusted: ctx.isProjectTrusted() });
    config = loaded;

    for (const warning of loaded.warnings) ctx.ui.notify(`pi-profiles: ${warning}`, "warning");

    if (loaded.profiles.length > 0) {
      arrival.claimShortcut(loaded.shortcut, {
        description: "Switch to the next profile, or to no profile after the last",
        handler: async (shortcutCtx) => {
          const cycle = [...loaded.profiles, undefined];
          const selection = currentSelection(shortcutCtx);
          const index = cycle.findIndex((choice) => isCurrent(choice, selection));
          await switchTo(cycle[(index + 1) % cycle.length], shortcutCtx);
        }
      });
      if (ctx.mode === "tui") labelEditor(ctx);
    }

    arrival.commit(STARTUP_RANK, () => startProfile(event.reason, loaded, ctx));
  });

  pi.on("session_before_tree", async (_event, ctx) => {
    await switching;
    treeSelection = latestSelection(ctx.sessionManager.getBranch());
  });

  pi.on("session_tree", (_event, ctx) => {
    const selection = restoreTools(ctx, false, treeSelection);
    treeSelection = undefined;
    for (const warning of restorePresetsOf(ctx))
      ctx.ui.notify(`pi-profiles: ${warning}`, "warning");
    selectServers(selected(selection), ctx);
  });

  pi.on("session_before_switch", async () => {
    await switching;
  });

  lifecycle.onSessionShutdown(
    () => session.abort(),
    async (_event, ctx) => {
      await switching;
      if (ctx.mode === "tui") ctx.ui.setStatus(PRESETS_STATUS, undefined);
    }
  );

  prompt.part(PROMPT_RANK, (ctx) => selected(currentSelection(ctx))?.prompts.join("\n\n"));

  function enforceTools(): void {
    const tools = enforcedTools(pi.getActiveTools(), rules);
    if (tools) pi.setActiveTools(tools);
  }

  pi.on("before_agent_start", async (_event, ctx) => {
    await switching;
    enforceTools();
    const message = profileNotice(ctx.sessionManager.getBranch(), config?.profiles ?? []);

    return message && { message };
  });

  pi.on("turn_end", (event, ctx) => {
    enforceTools();
    const data = runRecord(ctx.sessionManager.getBranch(), config?.profiles ?? []);

    return data && { entries: [...event.entries, { type: "custom", customType: RUN_ENTRY, data }] };
  });

  const choices = () => [
    ...(config?.profiles ?? []).map((profile) => ({
      name: profile.name,
      description: compactDisplayText(profile.description),
      profile
    })),
    { name: CLEAR, description: "No profile", profile: undefined }
  ];

  function menuData(ctx: ExtensionContext): MenuData {
    const state = toolState(ctx);
    const selection = latestSelection(state.branch);
    const profile = selected(selection);
    const choices = [...(config?.profiles ?? []), undefined].map((choice) => ({
      name: choice?.name ?? CLEAR,
      profile: choice,
      current: isCurrent(choice, selection),
      change: planSwitch(choice, state).change,
      modelAvailable: !choice?.model || profileModel(choice.model, ctx) !== undefined
    }));

    return { choices, profile, tools: reportTools(state, rules, profile) };
  }

  pi.registerCommand("profile", {
    description: "Switch profile",
    getArgumentCompletions: (prefix) => nameCompletions(prefix, choices()),
    handler: async (args, ctx) => {
      let name = args.trim();

      if ((config?.profiles ?? []).length === 0 && name !== CLEAR) {
        ctx.ui.notify("No profiles are configured", "warning");

        return;
      }

      if (name === "" && ctx.mode === "tui") {
        const { ui } = ctx;
        const { signal } = session;

        const { openMenu } = await loadMenu();
        if (signal.aborted) return;
        await openMenu({
          ui,
          signal,
          data: menuData(ctx),
          onSwitch: async (profile) => {
            await switchTo(profile, ctx);
          }
        });

        return;
      }

      if (name === "" && ctx.hasUI) {
        const list = choices();
        const selection = currentSelection(ctx);
        const options = list.map(
          (choice) =>
            `${choice.name}${isCurrent(choice.profile, selection) ? " (current)" : ""}: ${choice.description}`
        );
        const choice = await ctx.ui.select("Profile", options, { signal: session.signal });
        if (choice === undefined) return;
        name = list[options.indexOf(choice)]?.name ?? "";
      }

      const choice = choose(name);
      if (choice) await switchTo(choice.profile, ctx);
      else
        ctx.ui.notify(
          `Usage: /profile <name> or /profile ${CLEAR}; no profile has that name`,
          "error"
        );
    }
  });

  function canChangePresets(ctx: ExtensionContext): boolean {
    if (session.signal.aborted) return false;
    if (ctx.isIdle() && !switching) return true;
    ctx.ui.notify(
      "MCP presets cannot change while the agent runs or a profile switch is in progress",
      "warning"
    );

    return false;
  }

  function changePresets(active: McpPreset[], ctx: ExtensionContext): void {
    savePresets(active, ctx);
    selectServers(selected(currentSelection(ctx)), ctx);
  }

  const activeNames = () =>
    presets.length > 0 ? presets.map(({ name }) => name).join(", ") : "none";

  function toggle(preset: McpPreset, ctx: ExtensionContext): void {
    if (!canChangePresets(ctx)) return;
    const result = togglePreset(preset, presets, config?.mcpPresets ?? []);

    if (!result.active) {
      const { conflict } = result;
      ctx.ui.notify(
        displayText(
          `MCP preset ${preset.name} not turned on: its server ${conflict.server} clashes with server ${conflict.other} of active preset ${conflict.preset.name}. Turn that preset off first.`
        ),
        "warning"
      );

      return;
    }

    changePresets(result.active, ctx);
    ctx.ui.notify(
      displayText(
        `MCP preset ${preset.name} ${result.enabled ? "on" : "off"}; active presets: ${activeNames()}`
      ),
      "info"
    );
  }

  function clearPresets(ctx: ExtensionContext): void {
    if (!canChangePresets(ctx)) return;
    changePresets([], ctx);
    ctx.ui.notify("MCP presets cleared", "info");
  }

  const presetChoices = () => [
    ...(config?.mcpPresets ?? []).map((preset) => ({
      name: preset.name,
      description: compactDisplayText(presetSummary(preset)),
      preset
    })),
    { name: CLEAR, description: "No MCP presets", preset: undefined }
  ];

  pi.registerCommand("mcp-presets", {
    description: "Turn MCP presets on or off",
    getArgumentCompletions: (prefix) => nameCompletions(prefix, presetChoices()),
    handler: async (args, ctx) => {
      let name = args.trim();
      const all = config?.mcpPresets ?? [];

      if (all.length === 0 && name !== CLEAR) {
        ctx.ui.notify("No MCP presets are configured", "warning");

        return;
      }

      if (name === "" && ctx.mode === "tui") {
        const { ui } = ctx;
        const { signal } = session;

        const { openPresetMenu } = await loadMenu();
        await openPresetMenu({
          ui,
          signal,
          presets: all,
          state: () => ({ active: presets, profile: selected(currentSelection(ctx)) }),
          onToggle: (preset) => toggle(preset, ctx)
        });

        return;
      }

      if (name === "" && ctx.hasUI) {
        const list = presetChoices();
        const options = list.map(({ name: choice, description, preset }) =>
          preset
            ? `[${presets.includes(preset) ? "x" : " "}] ${choice}: ${description}`
            : `${choice}: ${description}`
        );
        const choice = await ctx.ui.select("MCP presets", options, { signal: session.signal });
        if (choice === undefined) return;
        name = list[options.indexOf(choice)]?.name ?? "";
      }

      if (name === CLEAR) {
        clearPresets(ctx);

        return;
      }

      const preset = all.find((candidate) => candidate.name === name);
      if (preset) toggle(preset, ctx);
      else
        ctx.ui.notify(
          `Usage: /mcp-presets <name> or /mcp-presets ${CLEAR}; no MCP preset has that name`,
          "error"
        );
    }
  });
}
