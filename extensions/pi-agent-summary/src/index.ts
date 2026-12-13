import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { joinLifecycle } from "@pi-mono/libs/lifecycle";
import { formatRunningDuration } from "@pi-mono/libs/tui/duration";
import { registerWorkingMessage } from "@pi-mono/libs/working-message";
import { isVirtualModel } from "@pi-mono/utils/model-reference";

import { counterChannel, counterSchema, maxCounters } from "./counters.ts";
import { createSummaryRenderer } from "./render.ts";
import { summaryEntryType, type RunSummary } from "./summary.ts";
import { RunThroughput } from "./throughput.ts";

const earlyTimerMarginMs = 10;

export default function piAgentSummary(pi: ExtensionAPI): void {
  const lifecycle = joinLifecycle(pi, { id: "pi-agent-summary" });
  const elapsed = registerWorkingMessage(pi, {
    id: "pi-agent-summary.elapsed",
    label: "Elapsed time",
    contributor: "pi-agent-summary"
  });
  const rate = registerWorkingMessage(pi, {
    id: "pi-agent-summary.throughput",
    label: "Output rate",
    contributor: "pi-agent-summary"
  });
  let run:
    | {
        startedAt: number;
        bashCalls: Set<string>;
        models: NonNullable<RunSummary["models"]>;
        counters: NonNullable<RunSummary["counters"]>;
        throughput: RunThroughput;
      }
    | undefined;
  let tick: ReturnType<typeof setTimeout> | undefined;
  let revoked = false;

  const stopTimer = () => {
    clearTimeout(tick);
    tick = undefined;
    elapsed.setText(undefined);
    rate.setText(undefined);
  };

  const reset = () => {
    run = undefined;
    stopTimer();
  };

  pi.registerEntryRenderer(summaryEntryType, createSummaryRenderer());
  pi.events.on(counterChannel, (data) => {
    const parsed = counterSchema.safeParse(data);
    if (!run || !parsed.success) return;
    const counter = run.counters.find(({ id }) => id === parsed.data.id);
    if (counter) counter.count++;
    else if (run.counters.length < maxCounters) run.counters.push({ ...parsed.data, count: 1 });
  });
  pi.on("session_start", () => {
    revoked = false;
    reset();
  });
  lifecycle.onAgentStart((_event, ctx, at) => {
    if (revoked || run) return;
    const throughput = new RunThroughput();
    run = { startedAt: at, bashCalls: new Set(), throughput, models: [], counters: [] };
    if (ctx.mode !== "tui") return;

    const update = () => {
      const ms = performance.now() - at;
      elapsed.setText(formatRunningDuration(Math.floor(ms)));
      rate.setText(throughput.text());
      tick = setTimeout(update, 1000 - (ms % 1000) + earlyTimerMarginMs);
      tick.unref();
    };

    update();
  });
  pi.on("message_update", (event) => run?.throughput.update(event));
  pi.on("message_end", (event) => {
    const message = event.message;
    if (message.role !== "assistant" || !run) return;
    run.throughput.end(message.usage.output, message.durationMs);
    if (message.stopReason === "error" || isVirtualModel(message)) return;
    const { provider, model: id, thinkingLevel } = message;
    if (
      !run.models.some(
        (used) =>
          used.provider === provider && used.id === id && used.thinkingLevel === thinkingLevel
      )
    )
      run.models.push({ provider, id, ...(thinkingLevel && { thinkingLevel }) });
  });
  pi.on("tool_execution_start", (event) => {
    if (event.toolName === "bash") run?.bashCalls.add(event.toolCallId);
  });
  pi.on("agent_settled", () => {
    const at = performance.now();
    if (!run) return;
    const finishedAt = Math.round(Date.now() - (performance.now() - at));
    const finished = run;
    run = undefined;
    const throughput = finished.throughput.finish();
    const durationMs = Math.floor(at - finished.startedAt);
    stopTimer();
    pi.appendEntry<RunSummary>(summaryEntryType, {
      durationMs,
      finishedAt,
      ...(finished.models.length > 0 && { models: finished.models }),
      ...(throughput && { throughput }),
      ...(finished.counters.length > 0 && { counters: finished.counters }),
      bashCalls: finished.bashCalls.size
    });
  });
  lifecycle.onSessionShutdown(() => {
    revoked = true;
    reset();
  });
}
