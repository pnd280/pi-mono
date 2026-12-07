import type { Theme } from "@earendil-works/pi-coding-agent";
import { ScrollView, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";
import type { KeybindingSource } from "@pi-mono/libs/tui/keybindings";
import { displayText } from "@pi-mono/libs/tui/terminal-text";
import { errorMessage } from "@pi-mono/utils/errors";

import { LogRewriteError, readLogTail } from "../jobs/log.ts";
import type { Jobs } from "../jobs/registry.ts";
import { Wrapped } from "../wrapped-lines.ts";
import { DetailView, jobRows, renderViewer } from "./viewer-frame.ts";

const LOG_REFRESH_MS = 1000;

export class JobLogView extends DetailView {
  private lines: string[] = [];
  private wrapped = new Wrapped([]);
  private command: string[];
  private loaded = false;
  private unavailable = "";
  private rewriting = false;
  private reading = false;
  private again = false;
  protected scroll = new ScrollView(
    { render: (width) => this.wrapped.rows(width), invalidate: () => this.invalidate() },
    { follow: "end", scrollbar: "hidden" }
  );
  private timer: ReturnType<typeof setInterval>;
  private unsubscribe: () => void;

  constructor(
    private jobs: Jobs,
    readonly jobId: string,
    tui: TUI,
    theme: Theme,
    keys: KeybindingSource,
    close: () => void
  ) {
    super(tui, theme, keys, "job", close);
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

  protected isWorking(): boolean {
    return this.record()?.state === "active";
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
      const output = displayText(await readLogTail(record.log_file));
      this.show(output ? output.replace(/\n$/, "").split("\n") : [], "");
    } catch (error) {
      if (error instanceof LogRewriteError && this.record()?.state === "active") {
        this.rewriting = true;
        this.unavailable = "";
        this.loaded = this.lines.length > 0;
      } else this.show([], `Log file unavailable: ${errorMessage(error)}`);
    } finally {
      this.reading = false;
    }

    this.tui.requestRender();

    if (this.again) {
      this.again = false;
      void this.read();
    }
  }

  private show(lines: string[], unavailable: string): void {
    this.lines = lines;
    this.unavailable = unavailable;
    this.rewriting = false;
    this.loaded = true;
    this.wrapped = new Wrapped(lines);
  }

  protected abort(): void {
    if (this.record()?.state === "active") void this.stop(() => this.jobs.abort(this.jobId));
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
      hints: this.hints(active),
      body: (height) => {
        const body = this.viewport(this.scroll, lines, height);
        body.lines = lines.length
          ? body.lines.map((row) => this.theme.fg("toolOutput", row))
          : this.placeholder(
              this.loaded ? "(no output)" : "Loading log…",
              width,
              height,
              this.unavailable
            );

        return body;
      }
    }).rows;
  }

  handleMouse(event: TuiMouseEvent) {
    if (this.active) return this.wheel(this.scroll, event);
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
