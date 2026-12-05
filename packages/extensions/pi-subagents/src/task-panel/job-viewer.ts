import type { Theme } from "@earendil-works/pi-coding-agent";
import {
  isKeyRelease,
  ScrollView,
  type Component,
  type TUI,
  type TuiMouseEvent
} from "@earendil-works/pi-tui";
import type { KeybindingSource } from "@pi-mono/libs/tui/keybindings";
import { compactDisplayText, displayText } from "@pi-mono/libs/tui/terminal-text";
import { wrapRows } from "@pi-mono/libs/tui/text-budget";
import { errorMessage } from "@pi-mono/utils/errors";

import { LogRewriteError, readLogTail } from "../jobs/log.ts";
import type { Jobs } from "../jobs/registry.ts";
import { Wrapped } from "../wrapped-lines.ts";
import { PanelControls } from "./controls.ts";
import { jobRows, renderViewer, Spinner, type ViewerBody } from "./viewer-frame.ts";

const LOG_REFRESH_MS = 1000;

export class JobLogView implements Component {
  private lines: string[] = [];
  private wrapped = new Wrapped([]);
  private command: string[];
  private working: Spinner | undefined;
  private loaded = false;
  private unavailable = "";
  private rewriting = false;
  private error = "";
  private active = true;
  private reading = false;
  private again = false;
  private scroll = new ScrollView(
    { render: (width) => this.wrapped.rows(width), invalidate: () => this.invalidate() },
    { follow: "end", scrollbar: "hidden" }
  );
  private timer: ReturnType<typeof setInterval>;
  private unsubscribe: () => void;
  private controls: PanelControls;

  constructor(
    private jobs: Jobs,
    readonly jobId: string,
    private tui: TUI,
    private theme: Theme,
    keys: KeybindingSource,
    private close: () => void
  ) {
    this.controls = new PanelControls(keys, "job");
    this.command = displayText(jobs.owned(jobId).command).split("\n");
    this.unsubscribe = jobs.subscribe(() => {
      this.updateWorking();
      void this.read();
    });
    this.timer = setInterval(() => {
      if (this.record()?.state === "active") void this.read();
      tui.requestRender();
    }, LOG_REFRESH_MS);
    this.updateWorking();
    void this.read();
  }

  private updateWorking(): void {
    const working = this.active && this.record()?.state === "active";

    if (working && !this.working) this.working = new Spinner(this.tui);
    else if (!working && this.working) {
      this.working.stop();
      this.working = undefined;
    }
  }

  private record() {
    return this.jobs.list().find((job) => job.job_id === this.jobId);
  }

  private async read(): Promise<void> {
    const record = this.record();
    if (!this.active || !record) return;

    if (this.reading) {
      this.again = true;

      return;
    }

    this.reading = true;

    try {
      const text = await readLogTail(record.log_file);
      const output = displayText(text);
      this.lines = output ? output.replace(/\n$/, "").split("\n") : [];
      this.unavailable = "";
      this.rewriting = false;
      this.loaded = true;
      this.wrapped = new Wrapped(this.lines);
    } catch (error) {
      if (error instanceof LogRewriteError && this.record()?.state === "active") {
        this.rewriting = true;
        this.unavailable = "";
        this.loaded = this.lines.length > 0;
      } else {
        this.rewriting = false;
        this.lines = [];
        this.unavailable = `Log file unavailable: ${errorMessage(error)}`;
        this.loaded = true;
        this.wrapped = new Wrapped(this.lines);
      }
    } finally {
      this.reading = false;
    }

    this.tui.requestRender();

    if (this.again) {
      this.again = false;
      void this.read();
    }
  }

  ownsFullscreenInput(data: string): boolean {
    return this.active && this.controls.actionFor(data) !== undefined;
  }

  handleInput(data: string): void {
    if (!this.active || isKeyRelease(data)) return;
    const action = this.controls.actionFor(data);
    if (action === "cancel") this.close();
    else if (action === "abort") void this.abort();
    else if (action === "up") this.scroll.scrollBy(-1);
    else if (action === "down") this.scroll.scrollBy(1);
    else if (action === "pageUp") this.scroll.scrollBy(-Math.max(1, this.scroll.viewportHeight));
    else if (action === "pageDown") this.scroll.scrollBy(Math.max(1, this.scroll.viewportHeight));
    else if (action === "first") this.scroll.scrollToStart();
    else if (action === "last") this.scroll.scrollToEnd();
    this.tui.requestRender();
  }

  private async abort(): Promise<void> {
    if (this.record()?.state !== "active") return;
    this.error = "";

    try {
      await this.jobs.abort(this.jobId);
    } catch (error) {
      if (this.active) this.error = errorMessage(error);
    }

    this.tui.requestRender();
  }

  render(width: number): string[] {
    const record = this.record();
    const active = record?.state === "active";
    const retained = this.rewriting && this.lines.length > 0;
    const lines = this.scroll.render(width);

    return renderViewer({
      tui: this.tui,
      theme: this.theme,
      width,
      kind: "job",
      subject: record && {
        description: record.description,
        id: record.job_id,
        metadata: jobRows(this.theme, record, this.command, this.working?.frame())
      },
      notice: retained ? "Updating log…" : undefined,
      diagnostics: this.error ? [this.error] : [],
      hints: [
        this.controls.hint("cancel", "back"),
        ...(active ? [this.controls.hint("abort", "abort")] : []),
        ...this.controls.scrollHints()
      ],
      body: (height) => this.body(lines, width, height)
    }).rows;
  }

  private body(lines: readonly string[], width: number, height: number): ViewerBody {
    this.scroll.updateLayout(lines.length, height, () => this.tui.requestRender());
    const above = this.scroll.scrollTop;
    let body = lines.slice(above, above + height).map((row) => this.theme.fg("toolOutput", row));
    const below = Math.max(0, lines.length - above - body.length);

    if (!lines.length)
      body = (
        this.unavailable
          ? wrapRows(compactDisplayText(this.unavailable), width).map((row) =>
              this.theme.fg("error", row)
            )
          : [this.theme.fg("dim", this.loaded ? "(no output)" : "Loading log…")]
      ).slice(0, height);

    return { lines: body, above, below };
  }

  handleMouse(event: TuiMouseEvent): ReturnType<NonNullable<Component["handleMouse"]>> {
    if (!this.active || event.type !== "wheel") return;
    this.scroll.scrollBy(event.wheelDelta ?? 0);

    return { handled: true };
  }

  invalidate(): void {
    this.wrapped = new Wrapped(this.lines);
  }

  dispose(): void {
    this.active = false;
    this.updateWorking();
    clearInterval(this.timer);
    this.unsubscribe();
  }
}
