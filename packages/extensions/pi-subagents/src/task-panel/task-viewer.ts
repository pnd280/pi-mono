import type { Theme } from "@earendil-works/pi-coding-agent";
import {
  ScrollView,
  truncateToWidth,
  visibleWidth,
  type Component,
  type TUI,
  type TuiMouseEvent
} from "@earendil-works/pi-tui";
import type { KeybindingSource } from "@pi-mono/libs/tui/keybindings";
import { errorMessage } from "@pi-mono/utils/errors";

import type { RunReader, TaskView } from "../history/reader.ts";
import type { Tasks } from "../tasks/registry.ts";
import { createRenderers } from "../tasks/render.ts";
import { DetailView, renderViewer, taskRows, type ViewerBody } from "./viewer-frame.ts";
import { TranscriptViewer } from "./viewer.ts";

export class TaskViewer extends DetailView {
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
