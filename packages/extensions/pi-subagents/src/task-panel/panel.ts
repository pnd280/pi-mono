import type { Theme } from "@earendil-works/pi-coding-agent";
import {
  isKeyRelease,
  ScrollView,
  truncateToWidth,
  type Component,
  type TUI,
  type TuiMouseEvent
} from "@earendil-works/pi-tui";
import { renderHintFooter } from "@pi-mono/libs/tui/components/hint-footer";
import type { KeybindingSource } from "@pi-mono/libs/tui/keybindings";
import { errorMessage } from "@pi-mono/utils/errors";

import type { RunReader } from "../history/reader.ts";
import type { Jobs } from "../jobs/registry.ts";
import type { Tasks } from "../tasks/registry.ts";
import { boardEntries, entryId, inView, renderBoard, views, type BoardEntry } from "./board.ts";
import { PanelControls, type PanelAction } from "./controls.ts";
import { JobLogView } from "./job-viewer.ts";
import { TaskViewer } from "./task-viewer.ts";
import { errorRows } from "./viewer-frame.ts";

const LIST_FRAME_ROWS = 6;
const PI_CHROME_ROWS = 4;
const MIN_ROWS = 10;

function allocateListRows(
  free: number,
  parts: { diagnostics: string[]; position: string[]; hints: string[] }
) {
  const take = <T>(list: readonly T[]): T[] => {
    const taken = list.slice(0, free);
    free -= taken.length;

    return taken;
  };

  const diagnostics = take(parts.diagnostics);
  const position = take(parts.position);
  const hintRows = 1 + take(parts.hints.slice(1)).length;
  const [afterTitle = [], afterTabs = [], beforeHints = []] = take([[""], [""], [""]]);

  return {
    diagnostics,
    position,
    hintRows,
    afterTitle,
    afterTabs,
    beforeHints,
    listRows: 1 + free
  };
}

export class TaskPanel implements Component {
  readonly capturesViewportInput = true;
  private view = 0;
  private selections = new Map<number, string>();
  private selected = 0;
  private entries: BoardEntry[] = [];
  private rowTargets: BoardEntry[] = [];
  private renderedTop = 0;
  private drawnSelection: string | undefined;
  private selectionLayout = "";
  private listScroll = new ScrollView(
    {
      render: (width) => {
        const board = renderBoard(this.theme, this.tasks, this.entries, this.selected, width);
        this.rowTargets = board.targets;

        return board.lines;
      },
      invalidate: () => {}
    },
    { scrollbar: "hidden" }
  );
  private bodyRows = 0;
  private bodyTop = 0;
  private detail: TaskViewer | JobLogView | undefined;
  private active = true;
  private error = "";
  private unsubscribe: () => void;
  private unsubscribeJobs: () => void;
  private timer: ReturnType<typeof setInterval>;
  private unobserve: () => void;
  private controls: PanelControls;

  constructor(
    private tasks: Tasks,
    private jobs: Jobs,
    private reader: RunReader,
    private tui: TUI,
    private theme: Theme,
    private keys: KeybindingSource,
    private close: () => void
  ) {
    this.controls = new PanelControls(keys, "panel");
    this.unsubscribe = tasks.subscribe(() => this.update());
    this.unsubscribeJobs = jobs.subscribe(() => this.update());
    this.timer = setInterval(() => tui.requestRender(), 1000);
    this.update();
    this.unobserve = tasks.tree.observe();
  }

  get viewingDetail(): boolean {
    return this.detail !== undefined;
  }

  private update(id = this.selectedEntry && entryId(this.selectedEntry)): void {
    const match = inView(this.view);
    this.entries = boardEntries(
      this.tasks.tree.list().filter(match),
      this.jobs.list().filter(match)
    );
    const index = this.entries.findIndex((entry) => entryId(entry) === id);
    this.selected = Math.max(
      0,
      Math.min(this.entries.length - 1, index < 0 ? this.selected : index)
    );
    this.tui.requestRender();
  }

  private get selectedEntry(): BoardEntry | undefined {
    return this.entries[this.selected];
  }

  private get target(): BoardEntry | undefined {
    const entry = this.selectedEntry;

    return entry && entryId(entry) === this.drawnSelection ? entry : undefined;
  }

  private closeDetail = () => {
    this.detail?.dispose();
    this.detail = undefined;
    this.tui.requestRender();
  };

  open(id: string): void {
    if (!this.active || !this.tasks.find(id)) return;
    this.error = "";

    if (!(this.detail instanceof TaskViewer)) {
      this.detail?.dispose();
      this.detail = new TaskViewer(
        this.tasks,
        this.reader,
        this.tui,
        this.theme,
        this.keys,
        this.closeDetail
      );
    }

    this.detail.open(id);
    this.tui.requestRender();
  }

  openJob(id: string): void {
    if (!this.active) return;
    const view = new JobLogView(this.jobs, id, this.tui, this.theme, this.keys, this.closeDetail);
    this.error = "";
    this.detail?.dispose();
    this.detail = view;
    this.tui.requestRender();
  }

  private openEntry(entry: BoardEntry): void {
    if (entry.kind === "task") this.open(entry.task.task_id);
    else this.openJob(entry.job.job_id);
  }

  handleInput(data: string): void {
    if (!this.active || isKeyRelease(data)) return;

    if (this.detail) this.detail.handleInput(data);
    else {
      const action = this.controls.actionFor(data);
      if (action === "cancel") this.close();
      else if (this.tui.terminal.rows >= MIN_ROWS) this.listInput(action);
    }

    this.tui.requestRender();
  }

  private listInput(action: PanelAction | undefined): void {
    const entry = this.selectedEntry;
    const target = this.target;
    const task = target?.kind === "task" ? target.task : undefined;
    let step = 0;
    if (action === "previousView") step = views.length - 1;
    else if (action === "nextView") step = 1;

    if (step) {
      if (entry) this.selections.set(this.view, entryId(entry));
      this.view = (this.view + step) % views.length;
      this.selected = 0;
      this.selectionLayout = "";
      this.update(this.selections.get(this.view));

      return;
    }

    if (action === "up") {
      this.selected = Math.max(0, this.selected - 1);
      this.selectionLayout = "";
    } else if (action === "down") {
      this.selected = Math.min(this.entries.length - 1, this.selected + 1);
      this.selectionLayout = "";
    } else if (action === "pageUp") this.listScroll.scrollBy(-this.bodyRows);
    else if (action === "pageDown") this.listScroll.scrollBy(this.bodyRows);
    else if (target && action === "confirm") this.openEntry(target);
    else if (task && action === "abort") void this.effect(() => this.tasks.abort(task.task_id));
    else if (target?.kind === "job" && action === "abort")
      void this.effect(() => this.jobs.abort(target.job.job_id));
    else if (task && action === "background")
      void this.effect(() => this.tasks.background(task.task_id));
  }

  private async effect(run: () => Promise<unknown>): Promise<void> {
    this.error = "";

    try {
      await run();
    } catch (error) {
      if (this.active) this.error = errorMessage(error);
    }

    if (this.active) this.update();
  }

  private actionHints(entry: BoardEntry): string[] {
    if (entry.kind === "job")
      return entry.job.state === "active" ? [this.controls.hint("abort", "abort")] : [];
    if (entry.task.state !== "active") return [];

    return [
      this.controls.hint("abort", "abort"),
      ...(entry.task.background ? [] : [this.controls.hint("background", "background")])
    ];
  }

  private tabs(): string {
    const tasks = this.tasks.tree.list();
    const jobs = this.jobs.list();

    return views
      .map(({ label }, index) => {
        const match = inView(index);
        const tab = `${label} ${tasks.filter(match).length + jobs.filter(match).length}`;

        return index === this.view
          ? this.theme.fg("accent", `[${tab}]`)
          : this.theme.fg("muted", tab);
      })
      .join(this.theme.fg("muted", " | "));
  }

  render(width: number): string[] {
    this.drawnSelection = undefined;
    if (this.detail) return this.detail.render(width);

    const { theme } = this;

    if (this.tui.terminal.rows < MIN_ROWS) {
      this.bodyRows = 0;

      return [this.controls.hint("cancel", "close"), `Resize to at least ${MIN_ROWS} rows.`]
        .slice(0, Math.max(0, this.tui.terminal.rows))
        .map((row) => truncateToWidth(row, width));
    }

    const tabs = this.tabs();
    const entry = this.selectedEntry;
    const free = this.tui.terminal.rows - PI_CHROME_ROWS - LIST_FRAME_ROWS;
    const footer = (selection: BoardEntry | undefined) =>
      renderHintFooter({
        width,
        maxRows: 1 + free,
        hints: [
          this.controls.hint("cancel", "close"),
          ...this.controls.navigationHints("up", "down", "select"),
          ...(selection ? [this.controls.hint("confirm", "inspect")] : []),
          this.controls.viewHint(),
          ...(selection ? this.actionHints(selection) : [])
        ],
        padding: "  ",
        separator: " · ",
        style: (text) => theme.fg("dim", text)
      });
    const help = footer(entry);
    const {
      diagnostics,
      position,
      hintRows,
      afterTitle,
      afterTabs,
      beforeHints,
      listRows: height
    } = allocateListRows(free, {
      diagnostics: this.error ? errorRows(theme, this.error, width) : [],
      position: this.entries.length
        ? [theme.fg("dim", `  (${this.selected + 1}/${this.entries.length})`)]
        : [],
      hints: help
    });
    const lines = this.listScroll.render(width);
    this.listScroll.updateLayout(lines.length, height, () => this.tui.requestRender());
    const start = entry ? this.rowTargets.indexOf(entry) : -1;
    const end = entry ? this.rowTargets.lastIndexOf(entry) + 1 : 0;
    const layout = `${this.selected}:${start}:${end}:${width}:${height}`;

    if (layout !== this.selectionLayout && start >= 0) {
      if (start < this.listScroll.scrollTop || end - start > height)
        this.listScroll.scrollTo(start);
      else if (end > this.listScroll.scrollTop + height) this.listScroll.scrollTo(end - height);
    }

    this.selectionLayout = layout;
    const above = this.listScroll.scrollTop;
    this.renderedTop = above;
    const visible = entry !== undefined && start >= above && start < above + height;
    this.drawnSelection = visible ? entryId(entry) : undefined;
    const body = lines.length
      ? lines.slice(above, above + height)
      : [theme.fg("dim", `  ${(views[this.view] ?? views[0]).empty}`)];
    this.bodyRows = body.length;
    const border = theme.fg("border", "─".repeat(width));
    const header = [
      border,
      theme.fg("accent", theme.bold("Subagents")),
      ...afterTitle,
      truncateToWidth(`${theme.fg("muted", "View: ")}${tabs}`, width, "…"),
      ...afterTabs
    ];
    this.bodyTop = header.length;

    return [
      ...header,
      ...body,
      ...position,
      ...diagnostics,
      ...beforeHints,
      ...(visible ? help : footer(undefined)).slice(0, hintRows),
      border
    ].map((row) => truncateToWidth(row, width, ""));
  }

  handleMouse(event: TuiMouseEvent): ReturnType<NonNullable<Component["handleMouse"]>> {
    if (!this.active) return;
    if (this.detail) return this.detail.handleMouse(event);

    if (event.y < this.bodyTop || event.y >= this.bodyTop + this.bodyRows) return;

    if (event.type === "wheel") {
      this.listScroll.scrollBy(event.wheelDelta ?? 0);

      return { handled: true };
    }

    if (event.type === "click" && event.button === "left") {
      const entry = this.rowTargets[this.renderedTop + event.y - this.bodyTop];
      if (!entry) return;
      const current = this.entries.findIndex((item) => entryId(item) === entryId(entry));
      if (current < 0) return;
      this.selected = current;
      this.openEntry(entry);

      return { handled: true };
    }
  }

  invalidate(): void {
    this.detail?.invalidate();
  }

  dispose(): void {
    this.active = false;
    this.detail?.dispose();
    clearInterval(this.timer);
    this.unobserve();
    this.unsubscribe();
    this.unsubscribeJobs();
  }
}
