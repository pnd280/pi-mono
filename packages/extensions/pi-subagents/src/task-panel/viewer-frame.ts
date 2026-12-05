import type { Theme } from "@earendil-works/pi-coding-agent";
import { Loader, truncateToWidth, visibleWidth, type TUI } from "@earendil-works/pi-tui";
import { renderHintFooter } from "@pi-mono/libs/tui/components/hint-footer";
import { renderOverflowBorder } from "@pi-mono/libs/tui/components/text-preview";
import { compactDisplayText, displayText } from "@pi-mono/libs/tui/terminal-text";
import { pack, wrapRows } from "@pi-mono/libs/tui/text-budget";
import { formatTokenCount } from "@pi-mono/libs/tui/token-count";

import { launchArgItems, type JobRecord } from "../details.ts";
import type { Compactions } from "../history/transcript.ts";
import type { TaskRecord } from "../tasks/records.ts";
import { elapsed } from "../tasks/render.ts";
import { contextLabel, status, usageParts } from "./board.ts";

export class Spinner extends Loader {
  constructor(tui: TUI) {
    super(
      tui,
      (text) => text,
      (text) => text,
      ""
    );
  }

  frame(): string {
    return this.getRenderedIndicator();
  }
}

const MIN_DESCRIPTION_WIDTH = 16;

function titleBorder(
  theme: Theme,
  kind: ViewerFrame["kind"],
  { description, id }: { description: string; id: string },
  width: number
): string {
  const border = (text: string) => theme.fg("border", text);
  const chip = ` ${kind.toUpperCase()} `;
  const lead = 2 + chip.length + 1;
  let right = compactDisplayText(`${kind} ${id.slice(0, 8)}`);
  const room = () => width - lead - 4 - (right ? visibleWidth(right) + 3 : 1);
  if (room() < MIN_DESCRIPTION_WIDTH) right = "";
  const title = (text: string) => theme.fg("toolTitle", theme.bold(text));
  const text = truncateToWidth(
    title(compactDisplayText(description)),
    Math.max(1, room()),
    title("…")
  );
  const tail = right ? ` ${theme.fg("dim", right)} ${border("─")}` : border("─");
  const fill = Math.max(1, width - lead - visibleWidth(text) - 1 - visibleWidth(tail));
  const color = kind === "task" ? "accent" : "bashMode";

  return truncateToWidth(
    `${border("─ ")}${theme.inverse(theme.fg(color, theme.bold(chip)))} ${text} ${border(
      "─".repeat(fill)
    )}${tail}`,
    width,
    ""
  );
}

export type MetadataRow = {
  label: string;
  values: string[];
  separator?: string;
  error?: boolean;
};

function metadataTable(theme: Theme, rows: readonly MetadataRow[], width: number): string[] {
  const shown = rows
    .map((row) => ({ ...row, values: row.values.filter(Boolean) }))
    .filter((row) => row.values.length);
  const column = Math.max(0, ...shown.map((row) => visibleWidth(row.label)));
  const indent = " ".repeat(column + 3);
  const stacked = width - indent.length < 2;
  const room = stacked ? width : width - indent.length;

  return shown.flatMap(({ label, values, separator, error }) => {
    const name = (text: string) => theme.fg(error ? "error" : "dim", text);
    const packed =
      separator === undefined
        ? values.flatMap((value) => wrapRows(value, room))
        : pack(values, theme.fg("dim", separator), room);
    if (stacked) return [...wrapRows(name(label), width), ...packed];

    return packed.map((value, index) =>
      index ? `${indent}${value}` : ` ${name(label.padEnd(column))}  ${value}`
    );
  });
}

function statusValue(
  theme: Theme,
  record: TaskRecord | JobRecord,
  background: boolean,
  frame: string | undefined
): string {
  const outcome = record.state === "inactive" ? record.outcome : null;
  const { glyph, color } = status({ state: record.state, outcome, background });
  if (record.state === "active")
    return theme.fg(color, `${frame ?? glyph} ${elapsed(record.started_at, null)}`);
  const time =
    record.ended_at === null
      ? ""
      : ` ${record.outcome === "completed" ? "in" : "after"} ${elapsed(record.started_at, record.ended_at)}`;

  return theme.fg(color, `${glyph} ${record.outcome}${time}`);
}

function contextValues(
  theme: Theme,
  record: TaskRecord,
  compactions: Compactions | undefined,
  frame: string | undefined
): string[] {
  const { context } = record;
  const share =
    context && context.tokens !== null
      ? ` (${((context.tokens / context.window) * 100).toFixed(1)}%)`
      : "";
  const use = compactions?.running
    ? `${frame ? `${theme.fg("accent", frame)} ` : ""}${theme.fg("muted", "compacting")}`
    : `${contextLabel(record)}${share}`;
  if (compactions?.tokensBefore === undefined) return [use];

  return [
    use,
    theme.fg("customMessageLabel", theme.bold(`compacted ${compactions.count}×`)),
    `${theme.fg("dim", "last from")} ${formatTokenCount(compactions.tokensBefore)}`
  ];
}

export function taskRows(
  theme: Theme,
  {
    record,
    parent,
    compactions,
    frame
  }: {
    record: TaskRecord;
    parent: TaskRecord | undefined;
    compactions: Compactions | undefined;
    frame: string | undefined;
  }
): MetadataRow[] {
  let mode = "";
  if (record.state === "active")
    mode = record.background ? theme.fg("warning", "background") : theme.fg("muted", "foreground");

  return [
    {
      label: "status",
      separator: " · ",
      values: [
        statusValue(theme, record, record.background, frame),
        mode,
        parent ? `${theme.fg("dim", "launched by")} ${compactDisplayText(parent.description)}` : ""
      ]
    },
    {
      label: "model",
      separator: " · ",
      values: [
        compactDisplayText(record.model),
        `${theme.fg("dim", "thinking")} ${compactDisplayText(record.thinking)}`
      ]
    },
    { label: "usage", values: [usageParts(record, true).join(" ")] },
    { label: "error", error: true, values: [compactDisplayText(record.error ?? "")] },
    {
      label: "context",
      separator: " · ",
      values: contextValues(theme, record, compactions, frame)
    },
    {
      label: "args",
      separator: " ",
      values: launchArgItems(record.requested_launch_args).map(displayText)
    }
  ];
}

export function jobRows(
  theme: Theme,
  record: JobRecord,
  command: readonly string[],
  frame: string | undefined
): MetadataRow[] {
  let exit = "";
  let error = "";

  if (record.state === "inactive") {
    const code = record.exit_code;
    exit = `${theme.fg("dim", "exit code")} ${code === null ? theme.fg("dim", "none") : code}`;
    error = compactDisplayText(record.error ?? "");
  }

  return [
    {
      label: "status",
      separator: " · ",
      values: [statusValue(theme, record, true, frame), exit]
    },
    { label: "error", error: true, values: [error] },
    { label: "log", values: [compactDisplayText(record.log_file)] },
    { label: "command", values: command.map((line) => theme.fg("mdCode", `$ ${line}`)) }
  ];
}

type ViewerParts = {
  title: string;
  metadata: readonly string[];
  notice: string;
  diagnostics: readonly string[];
  hints: readonly string[];
};

function fitViewer(
  rows: number,
  { title, metadata, notice, diagnostics, hints }: ViewerParts
): { header: string[]; footer: string[]; height: number } {
  let free = Math.max(0, rows - 4);

  const take = (list: readonly string[]) => {
    const taken = list.slice(0, free);
    free -= taken.length;

    return taken;
  };

  const first = take(hints.slice(0, 1));
  const shown = take(diagnostics);
  const header = [title, ...take(metadata)];
  const rest = take(hints.slice(1));
  const footer = [...take([notice]), ...shown, ...first, ...rest];

  return { header, footer, height: Math.max(0, rows - 2 - header.length - footer.length) };
}

export type ViewerBody = { lines: string[]; above: number; below: number };

export type ViewerFrame = {
  tui: TUI;
  theme: Theme;
  width: number;
  kind: "task" | "job";
  subject: { description: string; id: string; metadata: readonly MetadataRow[] } | undefined;
  notice?: string | undefined;
  diagnostics: readonly string[];
  hints: readonly string[];
  body: (height: number) => ViewerBody;
};

export function renderViewer({
  tui,
  theme,
  width,
  kind,
  subject,
  notice,
  diagnostics,
  hints,
  body
}: ViewerFrame): { rows: string[]; bodyTop: number } {
  const rows = Math.max(1, Math.floor(tui.terminal.rows * (tui.mode === "fullscreen" ? 1 : 3 / 4)));
  const { header, footer, height } = fitViewer(rows, {
    title: subject
      ? titleBorder(theme, kind, subject, width)
      : theme.fg("border", "─".repeat(width)),
    metadata: subject ? metadataTable(theme, subject.metadata, width) : [],
    notice: notice ? theme.fg("dim", truncateToWidth(notice, width)) : "",
    diagnostics: diagnostics.flatMap((text) =>
      wrapRows(compactDisplayText(text), width).map((row) => theme.fg("error", row))
    ),
    hints: renderHintFooter({
      width,
      maxRows: rows,
      hints,
      padding: "",
      separator: " · ",
      style: (text) => theme.fg("dim", text)
    })
  });
  const { lines, above, below } = body(height);
  const padding = Array.from({ length: height - lines.length }, () => "");
  const color = (text: string) => theme.fg("border", text);

  return {
    rows: [
      ...header,
      renderOverflowBorder(width, { color, direction: "↑", hidden: above }),
      ...lines,
      ...padding,
      ...footer,
      renderOverflowBorder(width, { color, direction: "↓", hidden: below })
    ]
      .slice(0, rows)
      .map((row) => truncateToWidth(row, width, "")),
    bodyTop: header.length + 1
  };
}
