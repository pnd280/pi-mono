import type { Theme } from "@earendil-works/pi-coding-agent";
import {
  isKeyRelease,
  ScrollView,
  truncateToWidth,
  visibleWidth,
  type Component,
  type TUI,
  type TuiMouseEvent
} from "@earendil-works/pi-tui";
import { renderHintFooter } from "@pi-mono/libs/tui/components/hint-footer";
import type { KeybindingSource } from "@pi-mono/libs/tui/keybindings";
import { errorMessage } from "@pi-mono/utils/errors";

import type { RunReader, TaskView } from "../history/reader.ts";
import type { Jobs } from "../jobs/registry.ts";
import type { Tasks } from "../tasks/registry.ts";
import { createRenderers } from "../tasks/render.ts";
import { boardEntries, entryId, inView, renderBoard, views, type BoardEntry } from "./board.ts";
import { PanelControls, type PanelAction } from "./controls.ts";
import { JobLogView } from "./job-viewer.ts";
import { DetailView, errorRows, renderViewer, taskRows, type ViewerBody } from "./viewer-frame.ts";
import { TranscriptViewer } from "./viewer.ts";

const LIST_FRAME_ROWS = 6;
const PI_CHROME_ROWS = 4;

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

class TranscriptView extends DetailView {
  private shown:
    | { id: string; source: TaskView; unsubscribe: () => void; viewer?: TranscriptViewer }
    | undefined;
  protected scroll: ScrollView | undefined;
  private expanded = false;
  private bodyRows = 0;
  private bodyTop = 1;
  private content = { width: 0, height: 0, top: 0 };
  private scrollbar: { top: number; height: number; content: number } | undefined;
  private grab: number | undefined;
  private unsubscribe: () => void;

  constructor(
    private tasks: Tasks,
    private reader: RunReader,
    tui: TUI,
    theme: Theme,
    keys: KeybindingSource,
    close: () => void
  ) {
    super(tui, theme, keys, "task", close);
    this.unsubscribe = tasks.subscribe(() => {
      this.updateWorking();
      this.tui.requestRender();
    });
  }

  protected isWorking(): boolean {
    return this.shown !== undefined && this.tasks.tree.find(this.shown.id)?.state === "active";
  }

  open(id: string): void {
    if (!this.active) return;
    const source = this.reader.observe(id);
    this.closeSource();
    this.error = "";
    this.shown = { id, source, unsubscribe: source.subscribe(() => this.installViewer()) };
    this.installViewer();
    this.updateWorking();
  }

  private installViewer(): void {
    if (!this.active) return;
    const shown = this.shown;
    const transcript = shown?.source.transcript;

    if (shown && !shown.viewer && transcript) {
      const open = (task_id: string) => {
        if (!this.tasks.find(task_id)) return;

        try {
          this.open(task_id);
        } catch (error) {
          this.error = errorMessage(error);
          this.tui.requestRender();
        }
      };

      const viewer = new TranscriptViewer(transcript, {
        ui: this.tui,
        cwd: shown.source.cwd,
        tools: new Map([
          ["subagent", createRenderers(open)],
          ["subagent_abort", createRenderers(open, "subagent_abort")]
        ])
      });
      viewer.setExpanded(this.expanded);
      shown.viewer = viewer;
      this.scroll = new ScrollView(viewer, { follow: "end", scrollbar: "hidden" });
    }

    this.tui.requestRender();
  }

  private closeSource(): void {
    this.shown?.unsubscribe();
    this.shown?.viewer?.dispose();
    this.shown?.source.dispose();
    this.shown = undefined;
    this.scroll = undefined;
    this.expanded = false;
    this.grab = undefined;
    this.scrollbar = undefined;
    this.updateWorking();
  }

  protected expand(): void {
    this.expanded = !this.expanded;
    this.shown?.viewer?.setExpanded(this.expanded);
  }

  protected abort(): void {
    const id = this.shown?.id;
    if (id && this.working)
      void this.stop(
        () => this.tasks.abort(id),
        () => this.shown?.id === id
      );
  }

  render(width: number): string[] {
    const { tree } = this.tasks;
    const record = this.shown && tree.find(this.shown.id);
    const parent = record?.parent_task_id ? tree.find(record.parent_task_id) : undefined;
    const { rows, bodyTop } = renderViewer({
      tui: this.tui,
      theme: this.theme,
      width,
      kind: "task",
      subject: record && {
        description: record.description,
        id: record.task_id,
        metadata: taskRows(
          this.theme,
          record,
          parent,
          this.shown?.source.transcript?.compactions(),
          this.working?.frame()
        )
      },
      diagnostics: [
        ...(this.shown?.viewer && this.shown.source.unavailable
          ? [this.shown.source.unavailable]
          : []),
        ...(this.error ? [this.error] : [])
      ],
      hints: this.hints(
        this.working !== undefined,
        this.controls.hint("expand", this.expanded ? "collapse" : "expand")
      ),
      body: (height) => this.body(width, height)
    });
    this.bodyTop = bodyTop;

    return rows;
  }

  private body(width: number, height: number): ViewerBody {
    const unavailable = this.shown?.source.unavailable ?? "";
    let body: ViewerBody = { lines: [], above: 0, below: 0 };
    this.scrollbar = undefined;

    if (!this.shown?.viewer || !this.scroll)
      body.lines = this.placeholder("Loading transcript…", width, height, unavailable);
    else {
      const contentWidth = width > 1 ? width - 1 : width;
      const lines = this.scroll.render(contentWidth);
      body = this.viewport(this.scroll, lines, height);
      this.content = { width: contentWidth, height: lines.length, top: body.above };
      if (contentWidth < width)
        body.lines = this.paintScrollbar(body.lines, contentWidth, lines.length);
      if (!lines.length && !unavailable)
        body.lines = this.placeholder(
          this.working ? "(no transcript yet)" : "(no transcript)",
          width,
          height
        );
    }

    this.bodyRows = body.lines.length;

    return body;
  }

  private paintScrollbar(body: string[], contentWidth: number, content: number): string[] {
    const track = body.length;
    if (!track || content <= track) return body;
    const thumb = Math.max(
      Math.min(2, track),
      Math.min(track, Math.round((track * track) / content))
    );
    const offset = Math.round(
      ((this.scroll?.scrollTop ?? 0) / (content - track)) * (track - thumb)
    );
    this.scrollbar = { top: offset, height: thumb, content };

    return body.map((line, row) => {
      const fitted = truncateToWidth(line, contentWidth, "");
      const gap = " ".repeat(Math.max(0, contentWidth - visibleWidth(fitted)));
      const bar =
        row >= offset && row < offset + thumb
          ? this.theme.fg("scrollbarThumb", "┃")
          : this.theme.fg("scrollbarTrack", "│");

      return `${fitted}\x1b[0m${gap}${bar}`;
    });
  }

  private dragScrollbar(row: number, grab: number): void {
    if (!this.scroll || !this.scrollbar) return;
    const { height, content } = this.scrollbar;
    const travel = this.bodyRows - height;
    const maxTop = Math.max(0, content - this.bodyRows);
    const thumbTop = Math.max(0, Math.min(travel, row - grab));
    this.scroll.scrollTo(travel === 0 ? 0 : Math.round((thumbTop / travel) * maxTop));
  }

  handleMouse(event: TuiMouseEvent): ReturnType<NonNullable<Component["handleMouse"]>> {
    const viewer = this.shown?.viewer;
    if (!this.active || !viewer || !this.scroll) return;
    if (event.type === "wheel") return this.wheel(this.scroll, event);
    const row = event.y - this.bodyTop;
    const scrollbar = this.scrollbarMouse(event, row);
    if (scrollbar) return scrollbar;
    if (row < 0 || row >= this.bodyRows || event.x < 0 || event.x >= this.content.width) return;

    return viewer.handleMouse({
      ...event,
      y: row + this.content.top,
      width: this.content.width,
      height: this.content.height
    });
  }

  private scrollbarMouse(
    event: TuiMouseEvent,
    row: number
  ): ReturnType<NonNullable<Component["handleMouse"]>> {
    const onScrollbar = event.x === this.content.width && row >= 0 && row < this.bodyRows;

    if (this.grab !== undefined && event.type === "release") {
      this.grab = undefined;

      return { handled: true };
    }

    if (
      this.grab === undefined &&
      this.scrollbar &&
      event.type === "press" &&
      event.button === "left" &&
      onScrollbar
    ) {
      const { top, height } = this.scrollbar;
      const onThumb = row >= top && row < top + height;
      this.grab = onThumb ? row - top : Math.floor(height / 2);
      if (onThumb) return { capture: true };
    }

    if (this.grab !== undefined && (event.type === "press" || event.type === "drag")) {
      this.dragScrollbar(row, this.grab);

      return { capture: true };
    }

    return this.grab !== undefined || (onScrollbar && this.scrollbar)
      ? { handled: true }
      : undefined;
  }

  invalidate(): void {
    this.shown?.viewer?.invalidate();
  }

  dispose(): void {
    this.active = false;
    this.unsubscribe();
    this.closeSource();
  }
}

export class TaskPanel implements Component {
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
  private detail: TranscriptView | JobLogView | undefined;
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

    if (!(this.detail instanceof TranscriptView)) {
      this.detail?.dispose();
      this.detail = new TranscriptView(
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

  ownsFullscreenInput(data: string): boolean {
    if (!this.active) return false;

    return this.detail
      ? this.detail.ownsFullscreenInput(data)
      : this.controls.actionFor(data) !== undefined;
  }

  handleInput(data: string): void {
    if (!this.active || isKeyRelease(data)) return;

    if (this.detail) this.detail.handleInput(data);
    else {
      const action = this.controls.actionFor(data);
      if (action === "cancel") this.close();
      else if (this.tui.terminal.rows >= 10) this.listInput(action);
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

    if (this.tui.terminal.rows < 10) {
      this.bodyRows = 0;

      return [this.controls.hint("cancel", "close"), "Resize to at least 10 rows."]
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
          ...this.controls.navigationHints("select"),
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
