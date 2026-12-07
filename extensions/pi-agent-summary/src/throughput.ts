import type { MessageUpdateEvent } from "@earendil-works/pi-coding-agent";

import type { RunSummary } from "./summary.ts";

export class RunThroughput {
  private visible: { at: number; chars: number } | undefined;
  private outputTokens = 0;
  private durationMs = 0;

  update({ assistantMessageEvent: event }: MessageUpdateEvent): void {
    if (event.type !== "text_delta" && event.type !== "toolcall_delta") return;
    if (!event.delta) return;
    if (this.visible) this.visible.chars += event.delta.length;
    else this.visible = { at: performance.now(), chars: 0 };
  }

  end(outputTokens: number, durationMs: number | undefined): void {
    this.visible = undefined;
    if (outputTokens <= 0) return;
    if (durationMs === undefined || durationMs <= 0) return;
    this.outputTokens += outputTokens;
    this.durationMs += durationMs;
  }

  text(): string {
    if (this.visible) {
      const seconds = (performance.now() - this.visible.at) / 1000;
      const tokens = this.visible.chars / 4;
      if (tokens > 0 && seconds > 0) return `${Math.round(tokens / seconds)}/s`;
    }

    if (this.outputTokens === 0) return "";

    return `${Math.round((this.outputTokens / this.durationMs) * 1000)}/s`;
  }

  finish(): RunSummary["throughput"] {
    if (this.outputTokens === 0) return;

    return { outputTokens: this.outputTokens, durationMs: this.durationMs };
  }
}
