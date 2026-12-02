import { getCurrentSystemMessage } from "@earendil-works/pi-ai";
import type { SessionEntry, ToolExposure, ToolInfo } from "@earendil-works/pi-coding-agent";
import { z } from "zod";

import {
  formatNoticeRefs,
  NOTICE_MESSAGE,
  profileNoticeSchema,
  type ProfileNoticeDetails,
  type ProfileRef
} from "./notice.ts";
import type { Profile } from "./settings.ts";

export const SELECTION_ENTRY = "pi-profiles.selection";

export const RUN_ENTRY = "pi-profiles.run";

const TOOL_SEARCH = "tool_search";

const selectionFields = {
  base: z.array(z.string()),
  tools: z.array(z.string()),
  deferred: z.array(z.union([z.string(), z.array(z.string())]))
};

const selectionSchema = z.union([
  z.object({
    name: z.string(),
    scope: z.enum(["global", "project"]),
    ...selectionFields
  }),
  z.object({
    name: z.undefined().optional(),
    scope: z.undefined().optional(),
    ...selectionFields
  })
]);

export type Selection = z.output<typeof selectionSchema>;

type Deferred = Selection["deferred"];

export type Rules = {
  deferred: Deferred;
  deny: readonly string[];
};

type ToolState = {
  branch: readonly SessionEntry[];
  active: readonly string[];
  tools: readonly ToolInfo[];
  searchReach: ToolInfo["reachesTools"];
};

export type ToolReport = {
  tool: ToolInfo;
  status: "active" | "deferred" | "searchable" | "off" | "hidden";
  search: "loads" | "cannot" | "inactive";
  group: readonly string[] | undefined;
  used: boolean;
  lists: ProfileLists | undefined;
};

type ProfileLists = {
  allow: "selects" | "unlisted" | "pattern" | undefined;
  deny: boolean;
  defer: "name" | "group" | undefined;
  activatesSearch: boolean;
};

type SwitchPlan = {
  tools: string[];
  change: string;
  settle(this: void, active: readonly string[]): { entry: Selection; rules: Rules; change: string };
};

type RestoreOptions = {
  reload: boolean;
  previous: Selection | undefined;
  profiles: readonly Profile[];
  messages: () => Parameters<typeof getCurrentSystemMessage>[0];
};

type RestorePlan = {
  selection: Selection | undefined;
  rules: Rules;
  tools: string[] | undefined;
};

export type ProfileNoticeMessage = {
  customType: typeof NOTICE_MESSAGE;
  content: string;
  display: true;
  details: ProfileNoticeDetails;
};

const runSchema = z.strictObject({});

type RunRecord = z.output<typeof runSchema>;

type EffectiveProfile = { profile: ProfileRef | undefined };

export function profileNotice(
  branch: readonly SessionEntry[],
  profiles: readonly Profile[]
): ProfileNoticeMessage | undefined {
  const lastRun = lastRunProfile(branch);
  if (!lastRun) return undefined;

  const selection = latestSelection(branch);
  const currentProfile = selectedProfile(selection, profiles);
  const current = currentProfile && { name: currentProfile.name, scope: currentProfile.scope };
  const previous = lastRun.profile;
  if (sameRef(previous, current)) return undefined;

  let details: ProfileNoticeDetails;
  if (previous && current) details = { kind: "switched", from: previous, to: current };
  else if (current) details = { kind: "set", to: current };
  else if (previous)
    details = {
      kind: sameRef(previous, selectionRef(selection)) ? "unavailable" : "cleared",
      from: previous
    };
  else return undefined;

  return {
    customType: NOTICE_MESSAGE,
    content: formatNoticeContent(details, currentProfile?.description),
    display: true,
    details
  };
}

export function runRecord(
  branch: readonly SessionEntry[],
  profiles: readonly Profile[]
): RunRecord | undefined {
  const profile = selectedProfile(latestSelection(branch), profiles);
  const current = profile && { name: profile.name, scope: profile.scope };
  if (current || sameRef(lastRunProfile(branch)?.profile, undefined)) return undefined;

  return {};
}

function lastRunProfile(branch: readonly SessionEntry[]): EffectiveProfile | undefined {
  let ran = false;

  for (let index = branch.length - 1; index >= 0; index--) {
    const entry = branch[index];
    ran ||= isRunEntry(entry);
    const recorded = ran ? recordedProfile(entry) : undefined;
    if (recorded) return recorded;
  }

  return ran ? { profile: undefined } : undefined;
}

const isRunEntry = (entry: SessionEntry | undefined) =>
  (entry?.type === "message" && entry.message.role === "assistant") ||
  (entry?.type === "custom_message" && entry.customType === NOTICE_MESSAGE) ||
  (entry?.type === "custom" && entry.customType === RUN_ENTRY);

function recordedProfile(entry: SessionEntry | undefined): EffectiveProfile | undefined {
  if (entry?.type === "custom_message" && entry.customType === NOTICE_MESSAGE) {
    const notice = profileNoticeSchema.safeParse(entry.details).data;
    if (!notice) return undefined;

    return notice.kind === "switched" || notice.kind === "set"
      ? { profile: notice.to }
      : { profile: undefined };
  }

  if (entry?.type === "custom" && entry.customType === RUN_ENTRY)
    return runSchema.safeParse(entry.data).success ? { profile: undefined } : undefined;

  const selection = decodeSelection(entry);

  return selection && { profile: selectionRef(selection) };
}

const selectionRef = (selection: Selection | undefined): ProfileRef | undefined =>
  selection?.name === undefined ? undefined : { name: selection.name, scope: selection.scope };

const sameRef = (a: ProfileRef | undefined, b: ProfileRef | undefined) =>
  a?.name === b?.name && a?.scope === b?.scope;

function formatNoticeContent(
  details: ProfileNoticeDetails,
  description: string | undefined
): string {
  const summary = description?.trim();
  const suffix = summary ? ` (${summary})` : "";
  const tail = "Follow the updated system prompt and tools. The user did not send this message.";

  switch (details.kind) {
    case "switched": {
      const { from, to } = formatNoticeRefs(details.from, details.to);

      return `The active profile switched from ${from} to ${to}${suffix}. ${tail}`;
    }

    case "set":
      return `The active profile is now ${details.to.name}${suffix}. ${tail}`;

    case "cleared":
      return `The active profile was cleared (was ${details.from.name}). ${tail}`;

    case "unavailable":
      return `Profile ${details.from.name} was deactivated because it is no longer available; no profile is active. ${tail}`;
  }
}

export const latestSelection = (branch: readonly SessionEntry[]) => latestEntry(branch)?.selection;

export const selectedProfile = (selection: Selection | undefined, profiles: readonly Profile[]) =>
  selection?.name === undefined
    ? undefined
    : profiles.find(({ name, scope }) => name === selection.name && scope === selection.scope);

export function planSwitch(profile: Profile | undefined, state: ToolState): SwitchPlan {
  const before = state.active;
  const base = baseTools(before, latestSelection(state.branch));
  const exposure = exposures(state.tools);
  const { tools, deferred } = profile
    ? profileTools(profile, {
        base,
        active: before,
        used: usedTools(state.branch),
        exposure,
        ownsToolSearch: ownsToolSearch(state)
      })
    : { tools: base, deferred: [] };
  const deferredNames = new Set(deferred.flat());
  const declared = tools.filter((name) => exposure.has(name) && exposure.get(name) !== "hidden");

  return {
    tools,
    change: describeChange(before, declared, deferredNames),
    settle: (active) => ({
      entry: {
        ...(profile ? { name: profile.name, scope: profile.scope } : {}),
        base: [...base].sort(),
        tools: [...active].sort(),
        deferred
      },
      rules: { deferred, deny: profile?.tools?.deny ?? [] },
      change: describeChange(before, active, deferredNames)
    })
  };
}

export function planRestore(state: ToolState, options: RestoreOptions): RestorePlan {
  const latest = latestEntry(state.branch);
  const selection = latest?.selection;
  const profile = selectedProfile(selection, options.profiles);
  const applies = (saved: Selection) =>
    saved.name === undefined || selectedProfile(saved, options.profiles) !== undefined;
  const applied = latest && applies(latest.selection) ? latest : undefined;
  const previous = options.previous && applies(options.previous) ? options.previous : undefined;
  const rules = { deferred: applied?.selection.deferred ?? [], deny: profile?.tools?.deny ?? [] };

  return {
    selection,
    rules,
    tools: restoreTarget(applied, state, { ...options, previous }, rules.deny)
  };
}

export function enforcedTools(active: readonly string[], rules: Rules): string[] | undefined {
  const denied = toolMatcher(rules.deny);
  const kept = active.filter((name) => !denied(name));

  return kept.length === active.length ? undefined : kept;
}

export function searchableTools(tools: readonly ToolInfo[], rules: Rules): ToolInfo[] {
  const names = new Set(rules.deferred.flat());
  const denied = toolMatcher(rules.deny);

  return tools
    .filter((tool) => !denied(tool.name))
    .map((tool): ToolInfo =>
      names.has(tool.name) && isDirect(tool.exposure) ? { ...tool, exposure: "deferred" } : tool
    );
}

export function withGroups(
  names: readonly string[],
  active: readonly string[],
  { deferred, deny }: Rules
): string[] {
  const loading = names.filter((name) => !active.includes(name));
  const groups = deferred.filter(
    (entry) => typeof entry !== "string" && entry.some((name) => loading.includes(name))
  );
  const denied = toolMatcher(deny);

  return [...new Set([...names, ...groups.flat().filter((name) => !denied(name))])];
}

export function reportTools(
  state: ToolState,
  rules: Rules,
  profile: Profile | undefined
): ToolReport[] {
  const owns = ownsToolSearch(state);
  const deferred = rules.deferred.flat();
  const used = usedTools(state.branch);
  const denied = toolMatcher(profile?.tools?.deny ?? []);
  const searchActive = state.active.includes(TOOL_SEARCH);
  const lists = profileLists(profile, baseTools(state.active, latestSelection(state.branch)), owns);

  const status = ({ name, exposure }: ToolInfo): ToolReport["status"] => {
    if (exposure === "hidden") return "hidden";
    if (state.active.includes(name)) return "active";
    if (owns && denied(name)) return "off";
    if (deferred.includes(name)) return "deferred";

    return isDirect(exposure) ? "off" : "searchable";
  };

  const search = ({ exposure }: ToolInfo): ToolReport["search"] => {
    if (!searchActive) return "inactive";

    return isDirect(exposure) && !owns ? "cannot" : "loads";
  };

  return state.tools.map((tool) => {
    const group = rules.deferred.find(
      (entry) => typeof entry !== "string" && entry.includes(tool.name)
    );

    return {
      tool,
      status: status(tool),
      search: search(tool),
      group:
        typeof group === "object"
          ? group.filter((name) => name !== tool.name && !denied(name))
          : undefined,
      used: used.has(tool.name),
      lists: lists(tool)
    };
  });
}

function latestEntry(
  branch: readonly SessionEntry[]
): { selection: Selection; index: number } | undefined {
  for (let index = branch.length - 1; index >= 0; index--) {
    const selection = decodeSelection(branch[index]);
    if (selection) return { selection, index };
  }

  return undefined;
}

function decodeSelection(entry: SessionEntry | undefined): Selection | undefined {
  return entry?.type === "custom" && entry.customType === SELECTION_ENTRY
    ? selectionSchema.safeParse(entry.data).data
    : undefined;
}

function loadoutRecordedAfter(branch: readonly SessionEntry[], index: number): boolean {
  return branch
    .slice(index + 1)
    .some(
      (entry) =>
        entry.type === "message" &&
        (entry.message.role === "system" || entry.message.role === "assistant")
    );
}

function usedTools(branch: readonly SessionEntry[]): Set<string> {
  return new Set(
    branch.flatMap((entry) =>
      entry.type === "message" && entry.message.role === "toolResult"
        ? [entry.message.toolName]
        : []
    )
  );
}

const exposures = (tools: readonly ToolInfo[]) =>
  new Map(tools.map((tool) => [tool.name, tool.exposure]));

function declaresSearch(
  tools: readonly string[],
  exposure: ReadonlyMap<string, ToolExposure>
): boolean {
  const search = exposure.get(TOOL_SEARCH);

  return search !== undefined && search !== "hidden" && tools.includes(TOOL_SEARCH);
}

const ownsToolSearch = ({ tools, searchReach }: ToolState) =>
  searchReach !== undefined &&
  tools.some(
    ({ name, exposure, reachesTools }) =>
      name === TOOL_SEARCH && exposure !== "hidden" && reachesTools === searchReach
  );

function baseTools(active: readonly string[], previous: Selection | undefined): string[] {
  if (!previous) return [...active];
  const added = previous.tools.filter((name) => !previous.base.includes(name));
  const removed = previous.base.filter((name) => !previous.tools.includes(name));

  return [
    ...active.filter((name) => !added.includes(name)),
    ...removed.filter((name) => !active.includes(name))
  ];
}

function toolMatcher(entries: readonly string[]): (name: string) => boolean {
  const names = new Set(entries.filter((entry) => !entry.includes("*")));
  const patterns = entries
    .filter((entry) => entry.includes("*"))
    .map(
      (entry) =>
        new RegExp(
          `^${entry
            .split("*")
            .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
            .join(".*")}$`
        )
    );

  return (name) => names.has(name) || patterns.some((pattern) => pattern.test(name));
}

const entryNames = (entry: string | readonly string[]) =>
  typeof entry === "string" ? [entry] : entry;

function deferEntryOf(defer: readonly (string | readonly string[])[]): (name: string) => number {
  const matchers = defer.map((entry) => toolMatcher(entryNames(entry)));

  return (name) => matchers.findIndex((matches) => matches(name));
}

const isDirect = (exposure: ToolExposure | undefined) =>
  exposure === "direct" || exposure === "model-only";

const allowPatternSelects = (
  name: string,
  exposure: ToolExposure | undefined,
  base: readonly string[]
) => isDirect(exposure) || base.includes(name);

function profileLists(
  profile: Profile | undefined,
  base: readonly string[],
  ownsSearch: boolean
): (tool: ToolInfo) => ProfileLists | undefined {
  if (!profile?.tools) return () => undefined;
  const { allow, deny = [], defer = [] } = profile.tools;
  const allowed = toolMatcher(allow ?? []);
  const denied = toolMatcher(deny);
  const deferEntry = deferEntryOf(defer);

  const allowList = ({ name, exposure }: ToolInfo): ProfileLists["allow"] => {
    if (!allow) return undefined;
    if (!allowed(name)) return "unlisted";

    return allow.includes(name) || allowPatternSelects(name, exposure, base)
      ? "selects"
      : "pattern";
  };

  const deferList = ({ name }: ToolInfo): ProfileLists["defer"] => {
    const entry = defer[deferEntry(name)];
    if (entry === undefined) return undefined;

    return typeof entry === "string" ? "name" : "group";
  };

  return (tool) => ({
    allow: allowList(tool),
    deny: denied(tool.name),
    defer: deferList(tool),
    activatesSearch: tool.name === TOOL_SEARCH && ownsSearch && !denied(tool.name)
  });
}

function deferUnits(
  candidates: readonly string[],
  defer: readonly (string | readonly string[])[],
  exposure: ReadonlyMap<string, ToolExposure>
): string[][] {
  const deferEntry = deferEntryOf(defer);
  const units = new Map<string | number, string[]>();

  for (const name of candidates) {
    const index = deferEntry(name);
    const tool = exposure.get(name);
    if (name === TOOL_SEARCH || tool === undefined || tool === "hidden" || index < 0) continue;
    const key = typeof defer[index] === "string" ? name : index;
    units.set(key, [...(units.get(key) ?? []), name]);
  }

  return [...units.values()];
}

type ResolveState = {
  base: readonly string[];
  active: readonly string[];
  used: ReadonlySet<string>;
  exposure: ReadonlyMap<string, ToolExposure>;
  ownsToolSearch: boolean;
};

function profileTools(
  profile: Profile,
  state: ResolveState
): { tools: string[]; deferred: Deferred } {
  const { allow, deny = [], defer = [] } = profile.tools ?? {};
  const denied = toolMatcher(deny);
  const searchesDirect = state.ownsToolSearch && !denied(TOOL_SEARCH);
  const selectable = [...state.exposure].flatMap(([name, exposure]) =>
    allowPatternSelects(name, exposure, state.base) ? [name] : []
  );
  const named = allow?.flatMap((entry) =>
    entry.includes("*") ? selectable.filter(toolMatcher([entry])) : [entry]
  );
  const candidates = [...new Set(named ?? state.base)].filter((name) => !denied(name));
  const units = deferUnits(candidates, defer, state.exposure);

  const loader = (name: string) => {
    const exposure = state.exposure.get(name);
    if (searchesDirect && isDirect(exposure)) return "direct";

    return exposure === "codemode" || exposure === "deferred" ? "native" : undefined;
  };

  const active = new Set(state.active);
  const deferrable = (unit: readonly string[]) =>
    (unit.length === 1 || searchesDirect) &&
    unit.every((name) => loader(name) && !(active.has(name) && state.used.has(name)));
  const deferring = new Set(units.filter(deferrable).flat());

  const tools: string[] = [];
  const direct: string[] = [];
  const native: string[] = [];

  for (const name of candidates) {
    if (!deferring.has(name)) tools.push(name);
    else (loader(name) === "direct" ? direct : native).push(name);
  }

  if (direct.length > 0 && !tools.includes(TOOL_SEARCH)) tools.push(TOOL_SEARCH);
  const searchDeclared = declaresSearch(tools, state.exposure);
  if (!searchDeclared) tools.push(...native);

  const off = [...direct, ...(searchDeclared ? native : [])];
  const deferred = units.flatMap((unit): Deferred => {
    const names = unit.filter((name) => off.includes(name));

    return names.length > 1 ? [names] : names;
  });

  return { tools, deferred };
}

function restoreTarget(
  latest: ReturnType<typeof latestEntry>,
  state: ToolState,
  { reload, previous, messages }: RestoreOptions,
  deny: readonly string[]
): string[] | undefined {
  if (!latest && !previous) return undefined;

  const message = getCurrentSystemMessage(messages());
  if (!latest && message) return undefined;
  const recorded =
    latest && loadoutRecordedAfter(state.branch, latest.index)
      ? (message?.toolsAdded ?? []).map(({ name }) => name)
      : undefined;
  const { active } = state;
  const exposure = exposures(state.tools);
  const tools = latest
    ? restoredTools(latest.selection, {
        active,
        recorded,
        reload,
        exposure,
        ownsToolSearch: ownsToolSearch(state),
        denied: toolMatcher(deny)
      })
    : baseTools(active, previous);

  const changed =
    active.some((name) => !tools.includes(name)) ||
    tools.some((name) => exposure.has(name) && !active.includes(name));

  return changed ? tools : undefined;
}

type RestoreState = {
  active: readonly string[];
  recorded: readonly string[] | undefined;
  reload: boolean;
  exposure: ReadonlyMap<string, ToolExposure>;
  ownsToolSearch: boolean;
  denied: (name: string) => boolean;
};

function restoredTools(selection: Selection, state: RestoreState): string[] {
  const { recorded } = state;
  const known = new Set([...selection.base, ...selection.tools, ...selection.deferred.flat()]);
  let tools: string[];

  if (state.reload) {
    const off = [...selection.base, ...selection.deferred.flat()].filter(
      (name) => !selection.tools.includes(name) && !recorded?.includes(name)
    );
    tools = state.active.filter((name) => !off.includes(name));
  } else if (recorded) {
    tools = state.active.filter((name) => recorded.includes(name) || !known.has(name));
  } else {
    const added = state.active.filter(
      (name) => !known.has(name) && isDirect(state.exposure.get(name)) && !state.denied(name)
    );
    tools = [...selection.tools, ...added];
  }

  const searchDeclared = !state.denied(TOOL_SEARCH) && declaresSearch(tools, state.exposure);

  if (!searchDeclared || !state.ownsToolSearch) {
    const unreachable = selection.deferred.flatMap((entry) =>
      typeof entry === "string" && searchDeclared
        ? [entry].filter((name) => isDirect(state.exposure.get(name)))
        : entryNames(entry).filter(
            (name) => state.exposure.has(name) && state.exposure.get(name) !== "hidden"
          )
    );
    tools.push(...unreachable.filter((name) => !tools.includes(name)));
  }

  return tools;
}

function describeChange(
  before: readonly string[],
  after: readonly string[],
  deferred: ReadonlySet<string>
): string {
  const off = before.filter((name) => !after.includes(name));
  const parts = Object.entries({
    added: after.filter((name) => !before.includes(name)),
    removed: off.filter((name) => !deferred.has(name)),
    deferred: off.filter((name) => deferred.has(name))
  })
    .filter(([, names]) => names.length > 0)
    .map(([change, names]) => `${change} ${[...names].sort().join(", ")}`);

  return parts.length > 0 ? `tools ${parts.join("; ")}` : "tools unchanged";
}
