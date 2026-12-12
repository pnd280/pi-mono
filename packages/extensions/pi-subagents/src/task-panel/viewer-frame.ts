import type { Theme } from "@earendil-works/pi-coding-agent";
import {
  isKeyRelease,
  Loader,
  truncateToWidth,
  visibleWidth,
  type Component,
  type ScrollView,
  type TUI,
  type TuiMouseEvent
} from "@earendil-works/pi-tui";
import { renderHintFooter } from "@pi-mono/libs/tui/components/hint-footer";
import { renderOverflowBorder } from "@pi-mono/libs/tui/components/text-preview";
import type { KeybindingSource } from "@pi-mono/libs/tui/keybindings";
import { compactDisplayText, displayText } from "@pi-mono/libs/tui/terminal-text";
import { pack, wrapRows } from "@pi-mono/libs/tui/text-budget";
import { formatTokenCount } from "@pi-mono/libs/tui/token-count";
import { errorMessage } from "@pi-mono/utils/errors";

import { launchArgItems, type JobRecord } from "../details.ts";
import type { Compactions } from "../history/transcript.ts";
import type { TaskRecord } from "../tasks/records.ts";
import { elapsed } from "../tasks/render.ts";
import { contextLabel, status, usageParts } from "./board.ts";
import { PanelControls, type PanelAction } from "./controls.ts";

class Spinner extends Loader {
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

export function errorRows(theme: Theme, text: string, width: number): string[] {
  return wrapRows(compactDisplayText(text), width).map((row) => theme.fg("error", row));
}

function scrollFor(scroll: ScrollView, action: PanelAction | undefined): void {
  if (action === "up") scroll.scrollBy(-1);
  else if (action === "down") scroll.scrollBy(1);
  else if (action === "pageUp") scroll.scrollBy(-Math.max(1, scroll.viewportHeight));
  else if (action === "pageDown") scroll.scrollBy(Math.max(1, scroll.viewportHeight));
  else if (action === "first") scroll.scrollTo(0, { disableFollow: true });
  else if (action === "last") scroll.scrollToEnd();
}

type MouseResult = ReturnType<NonNullable<Component["handleMouse"]>>;

export abstract class DetailView {
  protected active = true;
  protected working: Spinner | undefined;
  protected error = "";
  protected readonly controls: PanelControls;
  protected abstract scroll: ScrollView | undefined;

  constructor(
    protected tui: TUI,
    protected theme: Theme,
    keys: KeybindingSource,
    kind: "task" | "job",
    private close: () => void
  ) {
    this.controls = new PanelControls(keys, kind);
  }

  protected abstract isWorking(): boolean;
  protected abstract abort(): void;
  protected expand(): void {}

  protected updateWorking(): void {
    if (this.active && this.isWorking()) this.working ??= new Spinner(this.tui);
    else {
      this.working?.stop();
      this.working = undefined;
    }
  }

  ownsFullscreenInput(data: string): boolean {
    return this.active && this.controls.actionFor(data) !== undefined;
  }

  handleInput(data: string): void {
    if (!this.active || isKeyRelease(data)) return;
    const action = this.controls.actionFor(data);
    if (action === "cancel") this.close();
    else if (action === "abort") this.abort();
    else if (action === "expand") this.expand();
    else if (this.scroll) scrollFor(this.scroll, action);
    this.tui.requestRender();
  }

  protected async stop(run: () => Promise<unknown>, current = () => true): Promise<void> {
    this.error = "";

    try {
      await run();
    } catch (error) {
      if (this.active && current()) this.error = errorMessage(error);
    }

    this.tui.requestRender();
  }

  protected hints(abortable: boolean, ...extra: string[]): string[] {
    return [
      this.controls.hint("cancel", "back"),
      ...(abortable ? [this.controls.hint("abort", "abort")] : []),
      ...extra,
      ...this.controls.scrollHints()
    ];
  }

  protected viewport(scroll: ScrollView, lines: readonly string[], height: number): ViewerBody {
    scroll.updateLayout(lines.length, height, () => this.tui.requestRender());
    const above = scroll.scrollTop;
    const shown = lines.slice(above, above + height);

    return { lines: shown, above, below: Math.max(0, lines.length - above - shown.length) };
  }

  protected placeholder(text: string, width: number, height: number, error = ""): string[] {
    const rows = error ? errorRows(this.theme, error, width) : [this.theme.fg("dim", text)];

    return rows.slice(0, height);
  }

  protected wheel(scroll: ScrollView, event: TuiMouseEvent): MouseResult {
    if (event.type !== "wheel") return;
    scroll.scrollBy(event.wheelDelta ?? 0);

    return { handled: true };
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

type MetadataRow = {
  label: string;
  values: string[];
  separator: string | undefined;
  error: boolean;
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

const row = (label: string, values: string[], separator?: string, error = false): MetadataRow => ({
  label,
  values,
  separator,
  error
});

export function taskRows(
  theme: Theme,
  record: TaskRecord,
  parent: TaskRecord | undefined,
  compactions: Compactions | undefined,
  frame: string | undefined
): MetadataRow[] {
  let mode = "";
  if (record.state === "active")
    mode = record.background ? theme.fg("warning", "background") : theme.fg("muted", "foreground");

  return [
    row(
      "status",
      [
        statusValue(theme, record, record.background, frame),
        mode,
        parent ? `${theme.fg("dim", "launched by")} ${compactDisplayText(parent.description)}` : ""
      ],
      " · "
    ),
    row(
      "model",
      [
        compactDisplayText(record.model),
        `${theme.fg("dim", "thinking")} ${compactDisplayText(record.thinking)}`
      ],
      " · "
    ),
    row("usage", [usageParts(record, true).join(" ")]),
    row("error", [compactDisplayText(record.error ?? "")], undefined, true),
    row("context", contextValues(theme, record, compactions, frame), " · "),
    row("args", launchArgItems(record.requested_launch_args).map(displayText), " ")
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
    row("status", [statusValue(theme, record, true, frame), exit], " · "),
    row("error", [error], undefined, true),
    row("log", [compactDisplayText(record.log_file)]),
    row(
      "command",
      command.map((line) => theme.fg("mdCode", `$ ${line}`))
    )
  ];
}

export type ViewerBody = { lines: string[]; above: number; below: number };

type ViewerFrame = {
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
  let free = Math.max(0, rows - 4);

  const take = (list: readonly string[]) => {
    const taken = list.slice(0, free);
    free -= taken.length;

    return taken;
  };

  const title = subject
    ? titleBorder(theme, kind, subject, width)
    : theme.fg("border", "─".repeat(width));
  const metadata = subject ? metadataTable(theme, subject.metadata, width) : [];
  const hintRows = renderHintFooter({
    width,
    maxRows: rows,
    hints,
    padding: "",
    separator: " · ",
    style: (text) => theme.fg("dim", text)
  });
  const first = take(hintRows.slice(0, 1));
  const shown = take(diagnostics.flatMap((text) => errorRows(theme, text, width)));
  const header = [title, ...take(metadata)];
  const rest = take(hintRows.slice(1));
  const footer = [
    ...take([notice ? theme.fg("dim", truncateToWidth(notice, width)) : ""]),
    ...shown,
    ...first,
    ...rest
  ];
  const height = Math.max(0, rows - 2 - header.length - footer.length);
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
