import { getSettingsListTheme, type Theme } from "@earendil-works/pi-coding-agent";
import {
  truncateToWidth,
  type Component,
  type KeybindingsManager,
  type KeyId,
  type TUI,
  visibleWidth
} from "@earendil-works/pi-tui";
import { renderHintFooter } from "@pi-mono/libs/tui/components/hint-footer";
import { renderOverflowBorder } from "@pi-mono/libs/tui/components/text-preview";
import { KeyControls, requireCancelKey } from "@pi-mono/libs/tui/keybindings";
import { wrapRows } from "@pi-mono/libs/tui/text-budget";

import {
  deriveTaskHierarchy,
  projectTaskTreeEntries,
  type TaskTreeEntry
} from "../state/hierarchy.ts";
import type { Task } from "../state/model.ts";
import { blockedTaskIds } from "../state/reducer.ts";
import {
  formatTodosSummary,
  presentCompactTaskText,
  presentTaskDescription,
  TASK_STATUS_TEXT
} from "../text.ts";
import {
  formatTaskLine,
  formatTaskSubject,
  statusGlyph,
  TODO_TREE_GLYPH
} from "./task-presentation.ts";

type ViewOptions = {
  tasks: readonly Task[];
  theme: Pick<Theme, "fg" | "bold" | "strikethrough">;
  tui: Pick<TUI, "requestRender"> & { terminal: { rows: number } };
  keybindings: Pick<KeybindingsManager, "getKeys">;
  done(): void;
};

type ListLayout = {
  width: number;
  rows: readonly (readonly string[])[];
  rowStart: readonly number[];
  totalRows: number;
};

const ACTIONS = ["cancel", "confirm", "up", "down", "pageUp", "pageDown"] as const;

type TodoAction = (typeof ACTIONS)[number];

const EMPTY_TODOS_MESSAGE = "No todos yet. Ask the agent to add some.";

function clampScroll(scroll: number, totalRows: number, capacity: number): number {
  return Math.max(0, Math.min(scroll, Math.max(0, totalRows - capacity)));
}

export class TodosView implements Component {
  private selected = 0;
  private detail = false;
  private scroll = 0;
  private bodyLength = 0;
  private viewportCapacity = 1;
  private readonly entries: readonly TaskTreeEntry[];
  private readonly summary: string;
  private listLayout: ListLayout | undefined;
  private detailRows: { width: number; taskId: number; rows: string[] } | undefined;
  private readonly controls: KeyControls<TodoAction>;

  constructor(private readonly options: ViewOptions) {
    this.controls = new KeyControls(
      options.keybindings,
      ACTIONS.map((action) => ({
        action,
        id: `tui.select.${action}` as const,
        ...(action === "cancel" ? { exclude: (key: KeyId) => key === "ctrl+c" } : {})
      }))
    );
    requireCancelKey(this.controls.label("cancel"), "Todo browser");
    this.entries = projectTaskTreeEntries(
      deriveTaskHierarchy(options.tasks)?.entries.filter(
        (entry) => entry.task.status !== "deleted"
      ) ?? []
    );
    this.summary = formatTodosSummary(options.tasks);
  }

  private layout(width: number, bodyLength: number) {
    const rows = this.options.tui.terminal.rows;
    const reserve = Math.min(4, Math.floor(rows / 4), Math.max(0, rows - 8));
    const budget = rows - reserve;
    const hasEntries = this.entries.length > 0;
    const hints = budget >= 3,
      title = budget >= 5,
      borders = budget >= 7,
      summary = budget >= 8 && hasEntries && !this.detail;
    const chromeRows = Number(title) * 2 + Number(borders) * 2 + Number(summary);
    const maxFooterRows = hints ? Math.max(1, budget - chromeRows - 2) : 0;
    let capacity = Math.min(16, Math.max(1, budget - chromeRows - (hints ? 2 : 0)));
    let footer: string[] = [];

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const footerHints = this.footerHints(bodyLength, capacity);
      footer = hints
        ? renderHintFooter({
            width,
            maxRows: maxFooterRows,
            hints: footerHints,
            padding: "",
            separator: " · ",
            style: (text) => this.options.theme.fg("dim", text)
          })
        : [];
      const footerRows = footer.length ? footer.length + 1 : 0;
      const nextCapacity = Math.min(16, Math.max(1, budget - chromeRows - footerRows));
      if (nextCapacity === capacity) break;
      capacity = nextCapacity;
    }

    return { title, borders, summary, capacity, footer };
  }

  render(width: number): string[] {
    const { theme } = this.options;
    const selected = this.entries[this.selected]?.task;
    const detail = this.detail && selected ? this.detailRowsFor(selected, width) : undefined;
    const list = detail ? undefined : this.listRows(width);
    const rows =
      detail ??
      (list && list.totalRows > 0 ? this.visibleRows(list, width) : this.emptyRows(width));
    this.bodyLength = rows.length;
    const layout = this.layout(width, rows.length);
    this.viewportCapacity = layout.capacity;
    const selectedRow = list?.rowStart[this.selected];

    if (selectedRow !== undefined) {
      if (selectedRow < this.scroll) this.scroll = selectedRow;
      else if (selectedRow >= this.scroll + layout.capacity)
        this.scroll = selectedRow - layout.capacity + 1;
    }

    this.scroll = clampScroll(this.scroll, rows.length, layout.capacity);
    const body = rows.slice(this.scroll, this.scroll + layout.capacity);
    const color = (text: string) => theme.fg("border", text);
    const below = Math.max(0, this.bodyLength - this.scroll - layout.capacity);

    return [
      ...(layout.borders
        ? [renderOverflowBorder(width, { color, direction: "↑", hidden: this.scroll })]
        : []),
      ...(layout.title
        ? [
            theme.fg(
              "accent",
              theme.bold(this.detail && selected ? `Todo #${selected.id}` : "Todos")
            ),
            ""
          ]
        : []),
      ...(layout.summary
        ? [theme.fg("dim", `(${this.selected + 1}/${this.entries.length}) · ${this.summary}`)]
        : []),
      ...body,
      ...(layout.footer.length ? ["", ...layout.footer] : []),
      ...(layout.borders
        ? [renderOverflowBorder(width, { color, direction: "↓", hidden: below })]
        : [])
    ].map((line) => truncateToWidth(line, width));
  }

  private emptyRows(width: number): string[] {
    const message = this.options.tasks.length ? this.summary : EMPTY_TODOS_MESSAGE;

    return wrapRows(this.options.theme.fg("dim", `  ${message}`), width);
  }

  private detailRowsFor(task: Task, width: number): string[] {
    let cached = this.detailRows;

    if (!cached || cached.width !== width || cached.taskId !== task.id) {
      cached = { width, taskId: task.id, rows: this.taskDetailRows(task, width) };
      this.detailRows = cached;
    }

    return cached.rows;
  }

  private taskDetailRows(task: Task, width: number): string[] {
    const { theme } = this.options;
    const rows = [
      ...wrapRows(theme.bold(formatTaskSubject(task, theme)), width),
      ...wrapRows(
        `${statusGlyph(task.status, theme)} ${theme.fg("dim", TASK_STATUS_TEXT[task.status])}`,
        width
      )
    ];
    const description = presentTaskDescription(task.description ?? "");

    if (description.trim()) {
      rows.push(
        "",
        theme.fg("muted", theme.bold("Description")),
        ...wrapRows(theme.fg("text", description), width)
      );
    }

    const fields: [string, string][] = [];
    const owner = presentCompactTaskText(task.owner ?? "");
    const activity = presentCompactTaskText(task.inProgressLabel ?? "");
    if (owner) fields.push(["Owner", theme.fg("text", owner)]);
    if (activity) fields.push(["Activity", theme.fg("text", activity)]);

    const references = (label: string, ids: readonly number[]) => {
      if (ids.length) {
        fields.push([label, ids.map((id) => theme.fg("accent", `#${id}`)).join(", ")]);
      }
    };

    references("Parent", task.parentId === undefined ? [] : [task.parentId]);
    references(
      "Children",
      this.entries.filter((entry) => entry.task.parentId === task.id).map((entry) => entry.task.id)
    );
    references("Blocked by", task.blockedBy ?? []);
    references("Blocks", blockedTaskIds(this.options.tasks, task.id));

    if (fields.length) {
      rows.push("");

      for (const [label, value] of fields) {
        rows.push(...wrapRows(`${theme.fg("muted", `${label}:`)} ${value}`, width));
      }
    }

    return rows;
  }

  private listRows(width: number): ListLayout {
    const cached = this.listLayout;
    if (cached?.width === width) return cached;
    const rows = this.entries.map((_, index) => this.entryRows(index, width, "  "));
    let totalRows = 0;
    const rowStart = rows.map((entryRows) => (totalRows += entryRows.length) - entryRows.length);
    const layout: ListLayout = { width, rows, rowStart, totalRows };
    this.listLayout = layout;

    return layout;
  }

  private visibleRows(layout: ListLayout, width: number): string[] {
    const cursor = this.entryRows(this.selected, width, getSettingsListTheme().cursor);

    return layout.rows.flatMap((rows, index) => (index === this.selected ? cursor : rows));
  }

  private entryRows(index: number, width: number, marker: string): string[] {
    const { theme } = this.options;
    const entry = this.entries[index];
    if (!entry) return [];
    const { guide, branch, lastBranch } = TODO_TREE_GLYPH;
    const ancestors = entry.ancestorHasFollowingSibling
      .map((next) => (next ? `${guide}  ` : "   "))
      .join("");
    const hasChildren = this.entries[index + 1]?.task.parentId === entry.task.id;
    const glyph = statusGlyph(entry.task.status, theme);
    const content = formatTaskLine(entry.task, theme, { showId: true, showStatus: true }).slice(
      glyph.length + 1
    );
    const first = `${marker}${theme.fg("dim", `${ancestors}${entry.isLastSibling ? lastBranch : branch}`)} ${glyph} `;
    const rest = `${" ".repeat(visibleWidth(marker))}${theme.fg(
      "dim",
      `${ancestors}${entry.isLastSibling ? "   " : `${guide}  `}${hasChildren ? guide : " "} `
    )}`;

    return wrapRows(content, Math.max(1, width - visibleWidth(first))).map((row, line) =>
      truncateToWidth(`${line ? rest : first}${row}`, width, "")
    );
  }

  private footerHints(bodyLength: number, capacity: number): string[] {
    const cancel = this.controls.hint("cancel", this.detail ? "back" : "close");
    if (!this.entries.length) return [cancel];
    const arrows = this.controls.navigationHints("up", "down", this.detail ? "scroll" : "select");
    const hints = [
      cancel,
      ...arrows,
      ...(this.detail ? [] : [this.controls.hint("confirm", "details")])
    ];

    if (bodyLength > capacity) {
      hints.push(...this.controls.navigationHints("pageUp", "pageDown", "page"));
    }

    return hints;
  }

  ownsFullscreenInput(data: string): boolean {
    return this.controls.actionFor(data) !== undefined;
  }

  handleInput(data: string): void {
    const action = this.controls.actionFor(data);

    if (action === "cancel") {
      if (this.detail) {
        this.detail = false;
        this.scroll = 0;
        this.options.tui.requestRender();
      } else this.options.done();

      return;
    }

    if (!this.detail && action === "confirm" && this.entries[this.selected]) {
      this.detail = true;
      this.scroll = 0;
    } else {
      const page = Math.max(1, this.viewportCapacity - 1);
      const delta = action
        ? { up: -1, down: 1, pageUp: -page, pageDown: page, cancel: 0, confirm: 0 }[action]
        : 0;
      if (!delta) return;

      if (this.detail)
        this.scroll = clampScroll(this.scroll + delta, this.bodyLength, this.viewportCapacity);
      else {
        const rowStart =
          action === "pageUp" || action === "pageDown" ? this.listLayout?.rowStart : undefined;
        let next = this.selected + Math.sign(delta);

        if (rowStart) {
          const target = (rowStart[this.selected] ?? 0) + delta;
          const landed =
            delta > 0
              ? rowStart.filter((start) => start <= target).length - 1
              : rowStart.findIndex((start) => start >= target);
          if (delta > 0 ? landed > this.selected : landed < this.selected) next = landed;
        }

        this.selected = Math.max(0, Math.min(this.entries.length - 1, next));
      }
    }

    this.options.tui.requestRender();
  }

  invalidate(): void {
    this.listLayout = undefined;
    this.detailRows = undefined;
  }
}
