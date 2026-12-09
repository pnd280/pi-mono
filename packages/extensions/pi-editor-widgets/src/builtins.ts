import { relative, resolve, sep } from "node:path";

import type {
  AgentSession,
  ContextUsage,
  ReadonlyFooterDataProvider,
  SessionStats,
  Theme
} from "@earendil-works/pi-coding-agent";
import { compactDisplayText } from "@pi-mono/libs/tui/terminal-text";
import { formatTokenCount } from "@pi-mono/libs/tui/token-count";
import { containsPath } from "@pi-mono/utils/paths";

import type { GitStats, LineCounts } from "./git-changes.ts";

export const gitChangesId = "builtin:git-changes";

const compactTexts = new Map<string, string>();

function compact(text: string): string {
  let compacted = compactTexts.get(text);

  if (compacted === undefined) {
    if (compactTexts.size >= 64) compactTexts.clear();
    compacted = compactDisplayText(text);
    compactTexts.set(text, compacted);
  }

  return compacted;
}

function formatCwd(cwd: string, home = process.env.HOME || process.env.USERPROFILE): string {
  if (!home) return compactDisplayText(cwd);
  const root = resolve(home);
  const absolute = resolve(cwd);
  if (!containsPath(root, absolute)) return compactDisplayText(cwd);
  const path = relative(root, absolute);

  return compactDisplayText(`~${path ? sep + path : ""}`);
}

type UsageDisplay = "regular" | "compact" | "verbose";

type Usage = {
  tokens: SessionStats["tokens"];
  cost: number;
  hit: number | undefined;
  context: ContextUsage | undefined;
};

const usageCache = new WeakMap<AgentSession, { key: unknown[]; usage: Usage }>();

function usageOf(session: AgentSession): Usage {
  const manager = session.sessionManager;
  const key = [
    manager.getSessionId(),
    manager.getLeafId(),
    manager.getEntryCount(),
    session.routedModel?.model ?? session.model
  ];
  const cached = usageCache.get(session);
  if (cached && key.every((value, index) => value === cached.key[index])) return cached.usage;
  const stats = session.getSessionStats();
  let hit: number | undefined;
  const entries = manager.getEntries();

  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index];
    if (entry?.type !== "message" || entry.message.role !== "assistant") continue;
    const latest = entry.message.usage;
    const prompt = latest.input + latest.cacheRead + latest.cacheWrite;
    hit = prompt > 0 ? (latest.cacheRead / prompt) * 100 : undefined;
    break;
  }

  const usage = { tokens: stats.tokens, cost: stats.cost, hit, context: stats.contextUsage };
  usageCache.set(session, { key, usage });

  return usage;
}

function tokens(session: AgentSession, display: UsageDisplay): string {
  const { tokens: usage, cost, hit } = usageOf(session);
  const parts = (
    [
      ["input", "↑"],
      ["output", "↓"],
      ["cacheRead", "R"],
      ["cacheWrite", "W"]
    ] as const
  )
    .slice(0, display === "compact" ? 2 : 4)
    .flatMap(([key, prefix]) => (usage[key] ? [`${prefix}${formatTokenCount(usage[key])}`] : []));
  if (display === "compact") return parts.join(" ");
  if ((usage.cacheRead || usage.cacheWrite) && hit !== undefined)
    parts.push(`CH${hit.toFixed(1)}%`);
  const model = session.model;
  const subscription =
    model !== undefined &&
    (model.provider === "kimi-coding" || session.modelRuntime.isUsingSubscription(model.provider));
  if (cost || subscription) parts.push(`$${cost.toFixed(3)}${subscription ? " (sub)" : ""}`);

  return parts.join(" ");
}

function context(session: AgentSession, theme: Theme, display: UsageDisplay): string {
  const usage = usageOf(session).context;
  const tokens = usage?.tokens;
  const percent = usage?.percent;
  const window = usage?.contextWindow;
  const used = tokens == null ? "?" : formatTokenCount(tokens);
  const total = window === undefined ? "?" : formatTokenCount(window);
  const share = display === "compact" || percent == null ? "" : ` (${percent.toFixed(1)}%)`;
  let auto = session.autoCompactionEnabled ? " (auto)" : "";

  if (auto && display === "verbose" && window !== undefined) {
    let trigger = "?";

    try {
      const reserve = session.settingsManager.getCompactionReserveTokens(session.model);
      trigger = formatTokenCount(window - reserve);
    } catch {}

    auto = ` (auto ~${trigger})`;
  }

  const text = `${used}/${total}${share}${auto}`;
  const level = percent ?? 0;
  if (level > 90) return theme.fg("error", text);
  if (level > 70) return theme.fg("warning", text);

  return theme.fg("dim", text);
}

function gitChanges(stats: GitStats | undefined, theme: Theme): string {
  if (!stats) return "";

  const lines = ({ added, removed }: LineCounts) => {
    const parts: string[] = [];
    if (added || !removed) parts.push(theme.fg("toolDiffAdded", `+${added}`));
    if (removed || !added) parts.push(theme.fg("toolDiffRemoved", `-${removed}`));

    return parts.join(" ");
  };

  const parts: string[] = [];
  if (stats.unstaged.files) parts.push(lines(stats.unstaged));

  if (stats.staged.files) {
    const staged = lines(stats.staged);
    parts.push(
      stats.unstaged.files ? theme.fg("dim", "[") + staged + theme.fg("dim", "]") : staged
    );
  }

  if (stats.untracked) parts.push(theme.fg("dim", `U ${stats.untracked}`));

  return parts.join("  ");
}

export function builtinText(
  session: AgentSession,
  footer: ReadonlyFooterDataProvider,
  theme: Theme,
  {
    contextDisplay,
    tokensDisplay,
    git
  }: { contextDisplay: UsageDisplay; tokensDisplay: UsageDisplay; git: GitStats | undefined }
): Map<string, string> {
  const model = session.model;
  let modelText = "no-model";
  if (model)
    modelText = `${model.provider}/${model.id}${model.reasoning ? `:${session.thinkingLevel}` : ""}`;
  const routed = session.routedModel;
  if (routed)
    modelText += ` → ${routed.model.id}${routed.model.reasoning && routed.thinkingLevel ? `:${routed.thinkingLevel}` : ""}`;

  return new Map([
    ["builtin:cwd", theme.fg("dim", formatCwd(session.sessionManager.getCwd()))],
    ["builtin:git-branch", theme.fg("dim", compact(footer.getGitBranch() ?? ""))],
    [gitChangesId, gitChanges(git, theme)],
    [
      "builtin:session-title",
      theme.fg("dim", compact(session.sessionManager.getSessionName() ?? ""))
    ],
    [
      "builtin:no-session",
      session.sessionManager.isPersisted() ? "" : theme.fg("warning", "\u{F1643}")
    ],
    ["builtin:tokens", theme.fg("dim", tokens(session, tokensDisplay))],
    ["builtin:context", context(session, theme, contextDisplay)],
    ["builtin:model", theme.fg("dim", compact(modelText))]
  ]);
}
