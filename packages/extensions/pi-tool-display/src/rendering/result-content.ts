import { getCapabilities, stripTerminalSequences, truncateToWidth } from "@earendil-works/pi-tui";
import {
  highlightCodeBounded,
  highlightCodeSelection
} from "@pi-mono/libs/tui/components/code-highlight";
import { formatDuration } from "@pi-mono/libs/tui/duration";
import { TUI_GLYPHS } from "@pi-mono/libs/tui/glyphs";
import {
  compactDisplayText,
  displayText,
  sliceTerminalText,
  styledOutput
} from "@pi-mono/libs/tui/terminal-text";
import { wrapRows } from "@pi-mono/libs/tui/text-budget";
import { splitOutputText, type OutputText } from "@pi-mono/utils/output-text";

import type {
  BorrowedToolResult,
  McpFacts,
  NestedCall,
  ResultTextPart,
  ToolFamily
} from "../contracts.ts";
import { changeReasons, firstRetainedPatch, patchCandidates } from "../diff.ts";
import type { ParsedPatch } from "../patch.ts";
import { record, stringField } from "../values.ts";
import { renderDiffPanel } from "./diff-view/index.ts";
import {
  bodyWidth,
  COMPACT_OUTPUT_CHARACTERS,
  expansionHint,
  codeHighlightLimits,
  continuation,
  omission,
  output,
  wrap,
  message,
  reference,
  tree
} from "./format.ts";
import type { Projection } from "./types.ts";

const detailFamilies: ReadonlySet<ToolFamily> = new Set(["edit", "write", "shell"]);

type TreeItem = { rows: string[]; image?: true };

type ResultBody = Readonly<{
  items: readonly TreeItem[];
  annotations: readonly string[];
  panel: readonly string[];
}>;

const PREVIEW_LINES = 3;

export class PreparedResult {
  private body: ResultBody | undefined;
  private group: readonly string[] | undefined;

  constructor(
    private card: Projection,
    private narrow: Projection
  ) {}

  private get cardBody(): ResultBody {
    const p = this.card;

    return (this.body ??= p.result
      ? buildResultBody(p.result, p)
      : { items: [], annotations: [], panel: [] });
  }

  get hasBody(): boolean {
    return this.cardBody.items.some((item) => item.rows.length > 0);
  }

  rows(): string[] {
    const p = this.card;
    if (p.group && !p.expanded) return [];
    const { items, annotations, panel } = this.cardBody;

    return [...continuation(annotations, p, this.hasBody), ...panel, ...tree(items, p)];
  }

  get groupRows(): readonly string[] {
    if (this.group) return this.group;
    const p = this.card;
    if (!p.call || !p.result) return (this.group = []);
    const body = buildResultBody(p.result, this.narrow);

    return (this.group = [
      ...body.annotations,
      ...body.panel,
      ...body.items.flatMap((item) => item.rows)
    ]);
  }

  progressNotices(): string[] {
    const p = this.card;

    return continuation(p.result ? notices(p.result, p) : [], p, false);
  }

  progressPreview(): string[] {
    const p = this.card;
    const theme = p.theme;
    const width = bodyWidth(p.width);
    const result = p.result;
    if (!result) return [];
    const annotations = notices(result, p);
    const parts = textParts(result, p, false);
    const retained: ResultTextPart[] = [];
    let remaining = COMPACT_OUTPUT_CHARACTERS;
    let truncated = false;

    for (const [contentIndex, block] of result.content.entries()) {
      if (block.type !== "text") continue;
      const blockParts = parts(contentIndex, block.text);
      if (!blockParts.length) continue;

      if (retained.length) {
        if (remaining === 0) {
          truncated = true;
          break;
        }

        retained.push({ kind: "output", text: "\n" });
        remaining--;
      }

      for (const part of blockParts) {
        const text = sliceTerminalText(part.text, 0, remaining).text;
        retained.push({ ...part, text });
        remaining -= text.length;

        if (text.length < part.text.length) {
          truncated = true;
          break;
        }
      }

      if (truncated) break;
    }

    const allLines = wrapRows(styleResultParts(retained, p), Number.MAX_SAFE_INTEGER);
    const hasText = (line: string) => stripTerminalSequences(line).trim().length > 0;
    const first = allLines.findIndex(hasText);
    const end = allLines.reduce((end, line, index) => (hasText(line) ? index + 1 : end), 0);
    const lines = allLines.slice(Math.max(0, first), end);
    const shown = lines.length > PREVIEW_LINES + 1 ? PREVIEW_LINES : lines.length;
    const hidden = lines.length - shown;
    const rows =
      lines.length || truncated
        ? lines.slice(0, shown).map((line) => truncateToWidth(line, width, "…"))
        : [theme.fg("dim", "(no output)")];
    if (truncated || hidden > 0)
      rows.push(
        theme.fg(
          "dim",
          truncateToWidth(
            `… ${truncated ? "more output" : `${hidden} more lines`}${expansionHint(p)}`,
            width,
            "…"
          )
        )
      );

    return tree([{ rows: [...rows, ...annotations] }], p);
  }
}

function textParts(
  result: BorrowedToolResult,
  p: Projection,
  expanded: boolean
): (contentIndex: number, text: string) => ResultTextPart[] {
  const context = {
    ...p.context,
    isCancelled: p.outcome === "cancelled",
    expanded,
    hasImages: result.content.some((block) => block.type === "image"),
    result
  };

  return (contentIndex, text) =>
    p.adapter.textParts?.(text, p.context.args, { ...context, contentIndex }) ?? [
      { kind: p.context.isError ? "error" : "output", text }
    ];
}

const COMPACT_NESTED_CALLS = 8;

const nestedCallStatus = {
  running: { icon: "…", color: "warning" },
  success: { icon: TUI_GLYPHS.outcome.success, color: "success" },
  failure: { icon: TUI_GLYPHS.outcome.failure, color: "error" },
  cancelled: { icon: TUI_GLYPHS.outcome.cancelled, color: "warning" }
} as const;

function formatCost(cost: number): string {
  return `$${cost >= 0.01 ? cost.toFixed(2) : cost.toPrecision(2)}`;
}

function nestedCallRows(call: NestedCall, p: Projection): string[] {
  const width = bodyWidth(p.width);
  const status = nestedCallStatus[call.status];
  const fields = [
    p.theme.fg(status.color, status.icon),
    p.theme.fg("text", compactDisplayText(call.name))
  ];
  if (call.args) fields.push(p.theme.fg("muted", compactDisplayText(call.args)));
  if (call.durationMs !== undefined)
    fields.push(p.theme.fg("dim", formatDuration(call.durationMs)));
  if (call.cost !== undefined && call.cost > 0)
    fields.push(p.theme.fg("dim", formatCost(call.cost)));
  const line = fields.join(" ");
  if (!p.expanded) return [truncateToWidth(line, width, "…")];
  const rows = wrapRows(line, width);
  const color = call.status === "cancelled" ? "warning" : "error";
  if (call.error !== undefined && call.error !== "")
    for (const errorLine of displayText(call.error).split("\n"))
      rows.push(...wrapRows(p.theme.fg(color, errorLine), width - 2).map((row) => `  ${row}`));

  return rows;
}

function nestedCallItems(result: BorrowedToolResult, p: Projection): TreeItem[] {
  const calls = p.adapter.nestedCalls?.(result);
  if (calls === undefined || calls.length === 0) return [];
  const shown = p.expanded ? calls : calls.slice(-COMPACT_NESTED_CALLS);
  const rows: string[] = [];
  if (shown.length < calls.length)
    rows.push(omission(`${calls.length - shown.length} earlier calls`, p));

  for (const call of shown) rows.push(...nestedCallRows(call, p));
  const priced = calls.filter((call) => call.cost !== undefined && call.cost > 0);

  if (priced.length > 1) {
    const total = priced.reduce((sum, call) => sum + (call.cost ?? 0), 0);
    rows.push(...message(`Model calls: ${formatCost(total)}`, p, "muted"));
  }

  return [{ rows }];
}

function replacesOutput(p: Projection): boolean {
  return !p.expanded && !p.context.isError && !!p.summary && !p.summary.preserveOutput;
}

type PatchChange = { parsed: ParsedPatch; annotations: readonly string[] };

function patchPanel(change: PatchChange, p: Projection, footer: readonly string[]): string[] {
  const { parsed } = change;
  const oneSided =
    (parsed.added > 0 && parsed.removed === 0) || (parsed.removed > 0 && parsed.added === 0);
  const totals =
    p.adapter.family === "write" && oneSided
      ? []
      : [
          `${p.theme.fg("toolDiffAdded", `+${parsed.added}`)} ${p.theme.fg("toolDiffRemoved", `-${parsed.removed}`)}`
        ];

  return renderDiffPanel(parsed, {
    width: p.width,
    expanded: p.expanded,
    expansionHint: expansionHint(p),
    theme: p.theme,
    highlight: (source) =>
      highlightCodeBounded(source, {
        ...codeHighlightLimits,
        path: stringField(record(p.context.args).path)
      }),
    header: [...totals, ...change.annotations],
    footer
  });
}

function applicationFailure(p: Projection): string[] {
  const outcome = p.call?.operation?.outcome;
  if (!p.context.isError && outcome !== "failure") return [];

  const applied = outcome === "success";
  if (p.outcome === "cancelled")
    return message(
      applied ? "Tool call cancelled after application." : "Change application cancelled.",
      p,
      "warning"
    );

  return message(
    applied ? "Tool result reports failure after application." : "Failed to apply change",
    p,
    "error"
  );
}

function changeRows(
  result: BorrowedToolResult,
  p: Projection
): { rows: string[]; patch: PatchChange | undefined } {
  const change = p.call?.change;
  const candidates = patchCandidates(
    p.adapter.patch && !p.context.isError ? record(result.details).patch : undefined,
    change
  );
  const rows: string[] = [];
  let patch: PatchChange | undefined;

  if (candidates.length) {
    const unconfirmed = (observed: boolean | undefined) =>
      observed && p.call?.operation?.outcome !== "success"
        ? message("Proposed change; application not confirmed.", p, "warning")
        : [];
    const selected = firstRetainedPatch(candidates);
    if (selected) patch = { parsed: selected.parsed, annotations: unconfirmed(selected.observed) };
    else
      rows.push(
        ...unconfirmed(candidates.at(-1)?.observed),
        ...message("Patch display unavailable: invalid or oversized patch.", p, "warning")
      );
    rows.push(...applicationFailure(p));
  }

  if (!patch && change?.unavailable)
    rows.push(...message(changeReasons[change.unavailable], p, "warning"));

  return { rows, patch };
}

function mcpItems(facts: McpFacts, p: Projection): TreeItem[] {
  const items: TreeItem[] = [];
  const color = (
    {
      cancelled: "warning",
      failure: "error",
      success: "toolOutput",
      unavailable: "toolOutput"
    } as const
  )[p.outcome];

  textRuns(
    facts.content,
    (text) => (replacesOutput(p) ? [] : [{ kind: "output", text }]),
    (run) => items.push({ rows: resultPartRows(run, p, 10, { outputColor: color }) }),
    (mimeType) => items.push({ rows: wrap(media("Media", mimeType, p), p) })
  );

  return items;
}

function textRuns(
  blocks: BorrowedToolResult["content"] | McpFacts["content"],
  parts: (text: string, index: number) => readonly ResultTextPart[],
  onRun: (run: ResultTextPart[]) => void,
  onMedia: (mimeType: string, index: number) => void
): void {
  let run: ResultTextPart[] = [];

  for (const [index, block] of blocks.entries()) {
    if (block.type !== "text") {
      if (run.length) onRun(run);
      run = [];
      onMedia(block.mimeType, index);
      continue;
    }

    const blockParts = parts(block.text, index);
    if (!blockParts.length) continue;
    if (run.length) run.push({ kind: "output", text: "\n" });
    run.push(...blockParts);
  }

  if (run.length) onRun(run);
}

function media(label: string, mimeType: string, p: Projection): string {
  return `${reference(`[${label}: `, mimeType, p)}${p.theme.fg("dim", "]")}`;
}

function imageItems(content: BorrowedToolResult["content"], p: Projection): TreeItem[] {
  if (p.context.showImages && getCapabilities().images) return [];

  return content.flatMap((block) =>
    block.type === "image"
      ? [{ image: true, rows: wrap(media("Image", block.mimeType, p), p) }]
      : []
  );
}

type StyledSourcePart = ResultTextPart & { leadingSgr?: string };

type ThemeColor = Parameters<Projection["theme"]["fg"]>[0];

function resultPartSlice(
  parts: readonly ResultTextPart[],
  start: number,
  end: number,
  shellOutput: boolean
): StyledSourcePart[] {
  const selected: StyledSourcePart[] = [];
  let position = 0;

  for (const part of parts) {
    const partEnd = position + part.text.length;

    if (partEnd <= start) {
      position = partEnd;
      continue;
    }

    if (position >= end) break;

    const localStart = Math.max(0, start - position);
    const localEnd = Math.min(part.text.length, end - position);
    const slice = sliceTerminalText(part.text, localStart, localEnd, {
      preserveSgr: shellOutput && part.kind === "output" && localStart > 0
    });

    if (slice.text)
      selected.push({
        ...part,
        text: slice.text,
        ...(slice.leadingSgr ? { leadingSgr: slice.leadingSgr } : {})
      });

    position = partEnd;
  }

  return selected;
}

function styleResultParts(
  parts: readonly StyledSourcePart[],
  p: Projection,
  outputColor: ThemeColor = "toolOutput"
): string {
  return parts
    .map((part) => {
      if (!part.text) return "";
      if (part.kind !== "output")
        return p.theme.fg(
          (
            {
              annotation: "dim",
              value: "text",
              warning: "warning",
              error: p.outcome === "cancelled" ? "warning" : "error"
            } as const
          )[part.kind],
          displayText(part.text)
        );
      let content =
        p.adapter.family === "shell"
          ? styledOutput(`${part.leadingSgr ?? ""}${part.text}`)
          : displayText(part.text);

      if (p.adapter.family === "read" && p.expanded && !p.context.isError) {
        const options = {
          ...codeHighlightLimits,
          path: stringField(record(p.context.args).path)
        };
        content = part.selection
          ? highlightCodeSelection(part.text, {
              ...options,
              ranges: part.selection,
              mark: (text) => p.theme.bg("searchMatchBg", text)
            }).text
          : highlightCodeBounded(content, options);
      }

      return content ? p.theme.fg(outputColor, content) : "";
    })
    .join("");
}

function trimShellTrailingRows(text: string, p: Projection): string {
  if (p.adapter.family !== "shell") return text;
  let end = text.length;
  const trailingStyles: string[] = [];

  while (end > 0) {
    const newline = text.lastIndexOf("\n", end - 1);
    const row = text.slice(newline + 1, end);
    if (stripTerminalSequences(row).trim()) break;
    if (newline <= 0) return "";
    trailingStyles.push(row.replace(/\s/g, ""));
    end = newline;
  }

  return text.slice(0, end) + trailingStyles.reverse().join("");
}

function resultPartRows(
  parts: readonly ResultTextPart[],
  p: Projection,
  maximum: number,
  options: { empty?: string; outputColor?: ThemeColor } = {}
): string[] {
  const characters = partLength(parts);

  if (p.expanded || characters <= COMPACT_OUTPUT_CHARACTERS) {
    const styled = styleResultParts(parts, p, options.outputColor) || options.empty || "";
    const text = trimShellTrailingRows(styled, p);

    return output(text || (p.adapter.family === "shell" ? emptyOutputText(p) : ""), p, maximum);
  }

  const shell = p.adapter.family === "shell";
  const head = resultPartSlice(parts, 0, Math.ceil(COMPACT_OUTPUT_CHARACTERS / 2), shell);
  const tail = resultPartSlice(
    parts,
    characters - Math.floor(COMPACT_OUTPUT_CHARACTERS / 2),
    characters,
    shell
  );

  const width = bodyWidth(p.width);
  const more = omission("more output", p);

  return [
    ...wrapRows(styleResultParts(head, p, options.outputColor), width).slice(
      0,
      Math.ceil((maximum - 1) / 2)
    ),
    more,
    ...wrapRows(
      trimShellTrailingRows(styleResultParts(tail, p, options.outputColor), p),
      width
    ).slice(-Math.floor((maximum - 1) / 2))
  ];
}

function partLength(parts: readonly ResultTextPart[]): number {
  return parts.reduce((total, part) => total + part.text.length, 0);
}

function emptyOutputText(p: Projection): string {
  if (p.call?.lifecycle === "unavailable") return p.theme.fg("muted", "Output unavailable.");

  return p.theme.fg("dim", p.context.isPartial ? "Waiting for output…" : "(no output)");
}

function previewParts(preview: OutputText): ResultTextPart[] {
  return splitOutputText(preview).map(({ kind, text }) => ({
    kind: kind === "omission" ? "warning" : "output",
    text
  }));
}

function outputPreview(p: Projection): OutputText | undefined {
  const saved = p.expanded ? p.call?.savedOutput : undefined;
  if (saved?.text !== undefined) return { ...saved, text: saved.text };

  return p.call?.lifecycle !== "complete" ? p.call?.liveOutput : undefined;
}

function describedImage(
  content: BorrowedToolResult["content"],
  index: number,
  p: Projection
): boolean {
  if (p.context.isPartial || p.context.isError) return false;
  const previous = content[index - 1],
    image = content[index];

  return (
    previous?.type === "text" &&
    image?.type === "image" &&
    p.adapter.imageCaptionMimeType?.(previous.text) === image.mimeType
  );
}

function contentItems(result: BorrowedToolResult, p: Projection): TreeItem[] {
  if (replacesOutput(p)) return imageItems(result.content, p);
  const preview = outputPreview(p);
  const items: TreeItem[] = [];

  if (preview !== undefined) {
    items.push({
      rows: resultPartRows(previewParts(preview), p, 5, { empty: emptyOutputText(p) })
    });
    if (!p.context.isError) return [...items, ...imageItems(result.content, p)];
  }

  const parts = textParts(result, p, p.expanded);

  let runAfterImage = false;

  textRuns(
    result.content,
    (text, index) => parts(index, text),
    (run) => {
      const rows = resultPartRows(run, p, p.adapter.family === "invocation" ? 10 : 5, {
        empty: emptyOutputText(p)
      });
      if (runAfterImage) items.push({ rows });
      else appendDetails(items, rows);
    },
    (_, index) => {
      runAfterImage = true;
      if (!describedImage(result.content, index, p))
        items.push(...imageItems(result.content.slice(index, index + 1), p));
    }
  );

  if (!result.content.length && preview === undefined)
    items.push({ rows: output(emptyOutputText(p), p) });

  return items;
}

function appendDetails(items: TreeItem[], rows: string[]): void {
  if (!rows.length) return;
  const last = items.at(-1);
  if (last) last.rows.push(...rows);
  else items.push({ rows: [...rows] });
}

function missingHistory(p: Projection): boolean {
  return p.call?.origin === "historical" && p.adapter.id === "pi:write" && !p.call.change;
}

function notices(result: BorrowedToolResult, p: Projection): string[] {
  const notices = [...(p.adapter.notices?.(result, p.expanded) ?? [])];
  const path = p.call?.savedPath;
  if (path && !notices.some((notice) => notice.kind === "reference" && notice.value === path))
    notices.push({ kind: "reference", label: "Saved output", value: path });
  if (p.call?.savedOutput?.notice)
    notices.push({ kind: "warning", text: p.call.savedOutput.notice });
  if (missingHistory(p))
    notices.push({ kind: "unavailable", text: "Before-state unavailable; no historical diff." });
  const rows = notices.flatMap((notice) => {
    const text =
      notice.kind === "reference"
        ? reference(`${displayText(notice.label)}: `, notice.value, p)
        : p.theme.fg(
            ({ info: "dim", unavailable: "muted", warning: "warning" } as const)[notice.kind],
            displayText(notice.text)
          );

    return wrap(text, p);
  });

  if (p.expanded && p.call?.operation && !(p.adapter.family === "shell" && p.summary)) {
    const operation = p.call.operation;
    const color = (
      { failure: "error", cancelled: "warning", unavailable: "muted", success: "dim" } as const
    )[operation.outcome];
    const { durationMs } = p.call;
    const timing =
      durationMs === undefined ? "" : p.theme.fg("dim", `; ${formatDuration(durationMs)}`);
    const detail =
      p.theme.fg("dim", "Operation: ") +
      p.theme.fg(color, operation.outcome) +
      timing +
      (operation.exitCode !== undefined
        ? p.theme.fg("dim", "; exit ") + p.theme.fg(color, String(operation.exitCode ?? "unknown"))
        : "") +
      (operation.timedOut ? p.theme.fg("error", "; timed out") : "");
    rows.push(...wrap(detail, p));
  }

  return rows;
}

function annotateResult(items: TreeItem[], annotations: string[]): ResultBody {
  if (items.length === 1) appendDetails(items, annotations);
  else if (items.length > 1 && annotations.length) items.push({ rows: [...annotations] });
  else return { items, annotations, panel: [] };

  return { items, annotations: [], panel: [] };
}

function buildResultBody(current: BorrowedToolResult, p: Projection): ResultBody {
  const body = resultBody(current, p);
  if (!p.summary?.text) return body;
  const color = p.outcome === "cancelled" ? "warning" : "error";

  return {
    ...body,
    annotations: [
      ...message(p.summary.text, p, p.context.isError && !p.summary.neutral ? color : "dim"),
      ...body.annotations
    ]
  };
}

function resultBody(current: BorrowedToolResult, p: Projection): ResultBody {
  const annotations = notices(current, p);
  const nested = nestedCallItems(current, p);
  if (p.adapter.family === "read" && !p.expanded && !p.context.isError && !p.context.isPartial)
    return annotateResult([...nested, ...imageItems(current.content, p)], annotations);
  const change = changeRows(current, p);
  const facts = p.mcp;

  if (change.patch && !facts) {
    const details = p.context.isError
      ? contentItems(current, p).flatMap((item) => (item.image ? [] : item.rows))
      : [];

    return {
      items: [...nested, ...imageItems(current.content, p)],
      annotations: [],
      panel: patchPanel(change.patch, p, [...change.rows, ...details, ...annotations])
    };
  }

  const items: TreeItem[] = [...nested, ...(facts ? mcpItems(facts, p) : [])];

  if (!facts) {
    const content = contentItems(current, p);
    if (detailFamilies.has(p.adapter.family))
      appendDetails(
        items,
        content.flatMap((item) => item.rows)
      );
    else items.push(...content);
    appendDetails(items, change.rows);
  }

  const body = annotateResult(items, annotations);
  if (!facts) return body;

  return {
    items: body.items,
    annotations: [...(change.patch ? [] : change.rows), ...body.annotations],
    panel: change.patch ? patchPanel(change.patch, p, change.rows) : []
  };
}
