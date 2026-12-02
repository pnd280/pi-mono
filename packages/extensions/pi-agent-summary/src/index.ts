import type {
  ExtensionAPI,
  MessageEndEvent,
  MessageUpdateEvent,
  ToolExecutionStartEvent
} from "@earendil-works/pi-coding-agent";
import { joinLifecycle, type LifecycleAPI } from "@pi-mono/libs/lifecycle";
import { registerWorkingMessage, type WorkingMessageContext } from "@pi-mono/libs/working-message";

import { counterChannel, counterSchema, maxCounters } from "./counters.ts";
import { maxMilestones, milestoneChannel, milestoneSchema } from "./milestones.ts";
import { createSummaryRenderer } from "./render.ts";
import { summaryEntryType, type RunSummary } from "./summary.ts";
import { RunThroughput } from "./throughput.ts";
import { AgentTimer } from "./timer.ts";

export type SummaryContext = WorkingMessageContext;

export type SummaryEvents = {
  session_start: unknown;
  session_shutdown: unknown;
  agent_start: unknown;
  agent_settled: unknown;
  message_update: MessageUpdateEvent;
  message_end: MessageEndEvent;
  tool_execution_start: Pick<ToolExecutionStartEvent, "type" | "toolName" | "toolCallId" | "args">;
};

export type SummaryExtensionAPI = Pick<
  ExtensionAPI,
  "events" | "registerCommand" | "appendEntry" | "registerEntryRenderer"
> & {
  on<E extends keyof SummaryEvents>(
    event: E,
    handler: (event: SummaryEvents[E], ctx: SummaryContext) => void | Promise<void>
  ): void;
};

const virtualModelApi = "pi-virtual";

export default function piAgentSummary(pi: SummaryExtensionAPI & LifecycleAPI): void {
  const lifecycle = joinLifecycle(pi, { id: "pi-agent-summary" });
  const elapsed = registerWorkingMessage(pi, {
    id: "pi-agent-summary.elapsed",
    label: "Elapsed time",
    contributor: "pi-agent-summary",
    ownerRank: 200
  });
  const rate = registerWorkingMessage(pi, {
    id: "pi-agent-summary.throughput",
    label: "Output rate",
    contributor: "pi-agent-summary",
    ownerRank: 200
  });
  let run:
    | {
        bashCalls: Set<string>;
        models: NonNullable<RunSummary["models"]>;
        milestones: string[];
        counters: NonNullable<RunSummary["counters"]>;
        throughput: RunThroughput;
      }
    | undefined;
  const timer = new AgentTimer((text) => {
    elapsed.setText(text);
    rate.setText(text === undefined ? undefined : run?.throughput.text());
  });
  let revoked = false;

  const reset = () => {
    run = undefined;
    timer.reset();
  };

  pi.registerEntryRenderer(summaryEntryType, createSummaryRenderer());
  pi.events.on(milestoneChannel, (data) => {
    const parsed = milestoneSchema.safeParse(data);
    if (!run || !parsed.success) return;
    const { text } = parsed.data;
    if (run.milestones.length < maxMilestones && !run.milestones.includes(text))
      run.milestones.push(text);
  });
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
    if (revoked) return;
    run ??= {
      bashCalls: new Set(),
      throughput: new RunThroughput(),
      models: [],
      milestones: [],
      counters: []
    };
    timer.start(at, ctx.mode === "tui");
  });
  pi.on("message_update", (event) => run?.throughput.update(event));
  pi.on("message_end", (event) => {
    const message = event.message;
    if (message.role !== "assistant" || !run) return;
    run.throughput.end(message.usage.output, message.durationMs);
    if (message.stopReason === "error" || message.api === virtualModelApi) return;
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
    const duration = timer.finish(at);
    if (!duration) return;
    const throughput = finished.throughput.finish();
    pi.appendEntry<RunSummary>(summaryEntryType, {
      ...duration,
      finishedAt,
      ...(finished.models.length > 0 && { models: finished.models }),
      ...(throughput && { throughput }),
      ...(finished.milestones.length > 0 && { milestones: finished.milestones }),
      ...(finished.counters.length > 0 && { counters: finished.counters }),
      bashCalls: finished.bashCalls.size
    });
  });
  lifecycle.onSessionShutdown(() => {
    revoked = true;
    reset();
  });
}
