import { formatRunningDuration } from "@pi-mono/libs/tui/duration";

export class AgentTimer {
  private startedAt: number | undefined;
  private interval: ReturnType<typeof setInterval> | undefined;
  private readonly setText: (text?: string) => void;

  constructor(setText: (text?: string) => void) {
    this.setText = setText;
  }

  start(at: number, showWorkingMessage: boolean): void {
    if (this.startedAt !== undefined) return;
    this.startedAt = at;
    if (!showWorkingMessage) return;

    const update = () => this.setText(formatRunningDuration(this.elapsed()));

    update();
    this.interval = setInterval(update, 1000);
    this.interval.unref();
  }

  finish(at: number): { durationMs: number } | undefined {
    if (this.startedAt === undefined) return;
    const summary = { durationMs: this.elapsed(at) };
    this.reset();

    return summary;
  }

  reset(): void {
    if (this.interval !== undefined) clearInterval(this.interval);
    this.interval = undefined;
    this.startedAt = undefined;
    this.setText();
  }

  private elapsed(now = performance.now()): number {
    return this.startedAt === undefined ? 0 : Math.floor(now - this.startedAt);
  }
}
