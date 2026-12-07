import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { highlightCodeBounded } from "@pi-mono/libs/tui/components/code-highlight";
import { TUI_GLYPHS } from "@pi-mono/libs/tui/glyphs";
import {
  compactDisplayText,
  displayText,
  sliceTerminalText
} from "@pi-mono/libs/tui/terminal-text";
import { wrapHangingRows, wrapRows } from "@pi-mono/libs/tui/text-budget";

import {
  isLive,
  type DisplayCall,
  type DisplayCode,
  type DisplayGroup,
  type HeadingVerbs,
  type InvocationPart,
  type Outcome,
  type ToolFamily
} from "../contracts.ts";
import {
  invocationParts,
  invocationPartText,
  parametersText,
  serializeParameters
} from "../invocation.ts";
import { counts } from "../run-summary.ts";
import {
  bodyWidth,
  codeHighlightLimits,
  continuation,
  omission,
  styleParameters,
  tree,
  wrap
} from "./format.ts";
import { targetRows } from "./target-layout.ts";
import type { PreparedCard, PreparedGroup } from "./types.ts";

const COMPACT_HEADING_CHARACTERS = 16 * 1024;
const COMPACT_HEADING_ROWS = 3;
const COMPACT_CODE_ROWS = 10;
const inlineParameterFamilies: ReadonlySet<ToolFamily> = new Set(["shell", "invocation"]);

type HeadingColor = Parameters<Theme["fg"]>[0];

type HeadingDetail = { text: string; truncated: boolean };

function formatParts(
  parts: readonly InvocationPart[],
  p: PreparedCard,
  style: (part: InvocationPart, text: string) => string,
  relativeTo = p.context.cwd
): HeadingDetail {
  let remaining = p.expanded ? Infinity : COMPACT_HEADING_CHARACTERS;
  let text = "";

  for (const part of parts) {
    if (remaining <= 0) return { text, truncated: true };
    let source: string;
    let excerpt = false;
    if (part.kind === "parameters")
      ({ text: source, truncated: excerpt } = parametersText(part, remaining));
    else
      source =
        part.kind === "path" ? invocationPartText(part, p.context.cwd, relativeTo) : part.text;
    const retained = sliceTerminalText(source, 0, remaining).text;
    const normalized = displayText(retained);
    const prefix = sliceTerminalText(normalized, 0, remaining).text;
    if (prefix) text += style(part, prefix);
    if (excerpt || retained.length < source.length || prefix.length < normalized.length)
      return { text, truncated: true };
    remaining -= Math.max(retained.length, prefix.length);
  }

  return { text, truncated: false };
}

function previewRows(
  rows: string[],
  p: PreparedCard,
  detail: HeadingDetail,
  maximum = COMPACT_HEADING_ROWS
): string[] {
  if (p.expanded || (!detail.truncated && rows.length <= maximum + 1)) return rows;

  return [
    ...rows.slice(0, maximum),
    omission(detail.truncated ? "more details" : `${rows.length - maximum} more rows`, p)
  ];
}

function headingContinuation(
  rows: readonly string[],
  p: PreparedCard,
  hasChildren?: boolean
): string[] {
  return rows.length ? continuation(rows, p, hasChildren ?? p.preparedResult.hasBody) : [];
}

function titleRows(
  title: string,
  detail: HeadingDetail,
  p: PreparedCard,
  hasChildren?: boolean
): string[] {
  const width = bodyWidth(p.width);
  const [line = "", ...lines] = detail.text.split("\n");
  const [first = "", ...rest] =
    p.adapter.family === "invocation" &&
    visibleWidth(title) + 1 + visibleWidth(detail.text) > p.width
      ? []
      : wrapHangingRows(line, p.width - visibleWidth(title) - 1, width);
  if (line && !visibleWidth(first))
    return [
      truncateToWidth(title, p.width, "…"),
      ...headingContinuation(previewRows(wrapRows(detail.text, width), p, detail), p, hasChildren)
    ];
  rest.push(...lines.flatMap((source) => wrapRows(source, width)));

  return [
    truncateToWidth(`${title}${first ? ` ${first}` : ""}`, p.width, ""),
    ...headingContinuation(previewRows(rest, p, detail, COMPACT_HEADING_ROWS - 1), p, hasChildren)
  ];
}

function targetTitleRows(
  title: string,
  parts: readonly InvocationPart[],
  p: PreparedCard,
  hasChildren?: boolean
): string[] | undefined {
  const indent = visibleWidth(title) + 1;
  const options = { cwd: p.context.cwd, theme: p.theme, expanded: p.expanded };
  const rows = targetRows(parts, { ...options, width: p.width - indent });

  if (!rows) {
    const below = targetRows(parts, { ...options, width: bodyWidth(p.width) });

    return (
      below && [truncateToWidth(title, p.width, "…"), ...headingContinuation(below, p, hasChildren)]
    );
  }

  return [
    `${title}${rows.length ? ` ${rows[0]}` : ""}`,
    ...headingContinuation(
      rows.slice(1).map((row) => " ".repeat(Math.max(0, indent - 4)) + row),
      p,
      hasChildren
    )
  ];
}

const verbs: Record<ToolFamily, HeadingVerbs> = {
  read: { action: "Read", pending: "Reading", complete: "Read" },
  search: { action: "Search", pending: "Searching", complete: "Searched" },
  list: { action: "List", pending: "Listing", complete: "Listed" },
  shell: { action: "Run", pending: "Running", complete: "Ran" },
  edit: { action: "Edit", pending: "Editing", complete: "Edited" },
  write: { action: "Write", pending: "Writing", complete: "Wrote" },
  invocation: { action: "Call", pending: "Calling", complete: "Called" }
};

const terminalSuffix: Partial<Record<Outcome, string>> = {
  failure: "failed",
  cancelled: "cancelled",
  unavailable: "outcome unavailable"
};

const outcomeColor = {
  failure: "error",
  cancelled: "error",
  unavailable: "muted",
  success: "accent"
} as const satisfies Record<Outcome, HeadingColor>;

function groupActionColor(group: PreparedGroup): HeadingColor {
  const first = group.members[0];
  if (!first) return "accent";
  if (group.members.some(isLive)) return "warning";
  const color = (call: DisplayCall) => outcomeColor[group.interpret(call).outcome];
  const tone = color(first);

  return group.members.every((call) => color(call) === tone) ? tone : "accent";
}

function scopeHeading(
  group: DisplayGroup,
  p: PreparedCard,
  title: string,
  outcome: string
): string[] {
  const parts: InvocationPart[] = [
    { kind: group.scope.kind === "filter" ? "value" : "path", text: group.scope.value }
  ];
  let detail: HeadingDetail | undefined;
  const genericDetail = () =>
    (detail ??= formatParts(parts, p, (_part, text) => p.theme.fg("text", text)));
  const rows = targetTitleRows(title, parts, p, true) ?? titleRows(title, genericDetail(), p, true);
  if (!outcome) return rows;
  const suffix = p.theme.fg("dim", " · ") + outcome;

  const first = rows[0];

  if (rows.length === 1 && first !== undefined && visibleWidth(first + suffix) <= p.width) {
    rows[0] = first + suffix;

    return rows;
  }

  const scope =
    targetRows(parts, {
      width: bodyWidth(p.width),
      cwd: p.context.cwd,
      theme: p.theme,
      expanded: p.expanded
    }) ?? previewRows(wrap(genericDetail().text, p), p, genericDetail());

  const [titleRow = "", ...wrapped] = wrapHangingRows(title + suffix, p.width, bodyWidth(p.width));

  return [titleRow, ...headingContinuation([...wrapped, ...scope], p, true)];
}

function explorationVerbs(p: PreparedCard): HeadingVerbs {
  const source = p.headingVerbs ?? verbs[p.adapter.family];

  const plain = (verb: string) => {
    const text = compactDisplayText(verb);
    const separator = text.lastIndexOf(" · ");

    return separator < 0 ? text : text.slice(separator + 3);
  };

  return {
    action: plain(source.action),
    pending: plain(source.pending),
    complete: plain(source.complete)
  };
}

function groupMemberTitle(p: PreparedCard): string {
  const actionVerbs = explorationVerbs(p);
  const live = p.call !== undefined && isLive(p.call);
  if (live)
    return (
      p.theme.fg("warning", actionVerbs.pending) +
      (p.call.lifecycle === "executing" ? p.theme.fg("dim", " (running)") : "") +
      (p.call.lifecycle === "queued" ? p.theme.fg("dim", " (queued)") : "")
    );
  const suffix = terminalSuffix[p.outcome];

  return p.theme.fg(
    outcomeColor[p.outcome],
    suffix ? `${actionVerbs.action} ${suffix}` : actionVerbs.complete
  );
}

function groupHeading(group: PreparedGroup, p: PreparedCard): string[] {
  const first = group.members[0] === p.call;
  const active = first && group.members.some(isLive);
  const rows: string[] = [];

  if (first) {
    const outcomes = group.members
      .filter((call) => !isLive(call))
      .map((call) => group.interpret(call).outcome);
    const { failed, cancelled, unavailable } = counts(outcomes);
    const summary = [
      failed ? p.theme.fg("error", `${failed} failed`) : "",
      cancelled ? p.theme.fg("error", `${cancelled} cancelled`) : "",
      unavailable ? p.theme.fg("muted", `${unavailable} unavailable`) : ""
    ]
      .filter(Boolean)
      .join(p.theme.fg("dim", ", "));
    const titleColor = groupActionColor(group);

    if (group.title !== undefined) {
      const badge = summary ? `${p.theme.fg("dim", " · ")}${summary}` : "";

      const [titleRow = "", ...wrapped] = wrapHangingRows(
        markedTitle(p, titleColor, TUI_GLYPHS.bullet, compactDisplayText(group.title)) + badge,
        p.width,
        bodyWidth(p.width)
      );
      rows.push(titleRow, ...headingContinuation(wrapped, p, true));
    } else {
      const scopeVerbs =
        group.scope.kind === "filter"
          ? { pending: "Filtering", complete: "Filtered" }
          : { pending: "Exploring", complete: "Explored" };
      const title = markedTitle(
        p,
        titleColor,
        TUI_GLYPHS.bullet,
        active ? scopeVerbs.pending : scopeVerbs.complete
      );

      rows.push(...scopeHeading(group, p, title, summary));
    }
  }

  const relativeTo = group.scope.kind === "directory" ? group.scope.value : p.context.cwd;
  const title = groupMemberTitle(p);
  const indent = visibleWidth(title) + 1;
  const item = {
    rows: group.exploration.flatMap((entry) => {
      const options = { cwd: p.context.cwd, relativeTo, theme: p.theme, expanded: p.expanded };
      const target = targetRows(entry.parts, { ...options, width: bodyWidth(p.width) - indent });
      if (target)
        return [
          `${title} ${target[0] ?? ""}`,
          ...target.slice(1).map((row) => " ".repeat(indent) + row)
        ];
      const below = targetRows(entry.parts, { ...options, width: bodyWidth(p.width) });
      if (below) return [truncateToWidth(title, bodyWidth(p.width), "…"), ...below];

      const detail = formatParts(
        entry.parts,
        p,
        (part, text) => {
          if (part.kind === "annotation" || part.kind === "range") return p.theme.fg("dim", text);

          return p.theme.fg(part.kind === "pattern" ? "syntaxString" : "text", text);
        },
        relativeTo
      );

      return previewRows(wrap(`${title} ${detail.text}`, p), p, detail);
    })
  };
  item.rows.push(...p.preparedResult.groupRows.map((row) => `  ${row}`));
  rows.push(...tree([item], p, group.members.at(-1) !== p.call));

  return rows;
}

function markedTitle(p: PreparedCard, color: HeadingColor, marker: string, label: string): string {
  const shown = p.markerColor ? p.theme.fg(p.markerColor, marker) : marker;

  return `${p.theme.fg(color, shown)} ${p.theme.fg(color, p.theme.bold(label))}`;
}

function statusVerb(p: PreparedCard): string {
  const actionVerbs = p.headingVerbs ?? verbs[p.adapter.family];
  if (p.context.isPartial) return compactDisplayText(actionVerbs.pending);
  const suffix = terminalSuffix[p.outcome];
  if (suffix) return `${compactDisplayText(actionVerbs.action)} ${suffix}`;
  const created =
    p.adapter.family === "write" &&
    p.call?.change?.change === "creation" &&
    p.call.operation?.outcome === "success";

  return created ? "Created" : compactDisplayText(actionVerbs.complete);
}

function invocation(p: PreparedCard): readonly InvocationPart[] {
  const mcp = p.mcp;
  const name = mcp ? displayText(`${mcp.server}.${mcp.tool}`) : p.name;
  const parts = p.invocation ?? invocationParts(name, p.context.args, p.adapter.family);

  return parts.filter((part) => part.kind !== "parameters" || p.showParameters);
}

function invocationDetail(parts: readonly InvocationPart[], p: PreparedCard): HeadingDetail {
  return formatParts(parts, p, (part, text) => {
    if (part.kind === "annotation" || part.kind === "range") return p.theme.fg("dim", text);
    if (part.kind === "pattern") return p.theme.fg("syntaxString", text);
    if (part.kind === "parameters") return styleParameters(text, p.theme);
    if (p.adapter.family === "shell")
      return highlightCodeBounded(text, {
        ...codeHighlightLimits,
        language: p.name === "powershell" ? "powershell" : "bash"
      });

    return p.theme.fg(p.adapter.family === "invocation" ? "accent" : "text", text);
  });
}

function codeRows(code: DisplayCode, p: PreparedCard): string[] {
  const detail = formatParts([{ kind: "value", text: code.text }], p, (_part, text) => text);
  const source = detail.text.trimEnd();
  if (!source && !detail.truncated) return [];
  const highlighted = highlightCodeBounded(source, {
    ...codeHighlightLimits,
    language: code.language
  });
  const rows = highlighted.split("\n").flatMap((line) => (line ? wrap(line, p) : [""]));

  return previewRows(rows, p, detail, COMPACT_CODE_ROWS);
}

export function heading(p: PreparedCard): string[] {
  if (p.group && !p.expanded) return groupHeading(p.group, p);
  const title = markedTitle(
    p,
    p.context.isPartial ? "warning" : outcomeColor[p.outcome],
    p.expanded ? TUI_GLYPHS.expanded : TUI_GLYPHS.bullet,
    statusVerb(p)
  );
  const parts = invocation(p);
  const rows = targetTitleRows(title, parts, p) ?? titleRows(title, invocationDetail(parts, p), p);
  if (p.code) rows.push(...headingContinuation(codeRows(p.code, p), p));
  if (p.showParameters && p.expanded && !inlineParameterFamilies.has(p.adapter.family))
    rows.push(
      ...headingContinuation(
        wrap(styleParameters(displayText(serializeParameters(p.context.args, 2)), p.theme), p),
        p
      )
    );

  return rows;
}
