import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";

import type { Usage } from "@earendil-works/pi-ai";
import type {
  JsonAgentSessionEvent,
  RpcExtensionUIRequest,
  RpcExtensionUIResponse,
  SessionStats
} from "@earendil-works/pi-coding-agent";
import { lazyImport } from "@pi-mono/libs/lazy-import";

import { lateUsage, type LateUsage, type ModelIdentity } from "../background-result.ts";
import type { PiInvocation } from "../child/invocation.ts";
import type { ChildResult, ChildRun, ChildStart } from "../child/run.ts";
import type { SubagentsConfig } from "../config.ts";
import { END_ENTRY, KILL_GRACE_MS, RUN_ENTRY, STOP_GRACE_MS } from "../constants.ts";
import type { ChildMessage } from "../coordination/protocol.ts";
import type { ToolDetails } from "../details.ts";
import { WriterLease } from "../history/lease.ts";
import { checkSession } from "../history/sessions.ts";
import { boundedText, detailsUsage, usageDifference } from "../result.ts";
import type { Slot } from "./capacity.ts";
import {
  applyEvent,
  endRecord,
  endRun,
  startRun,
  type RunRecord,
  type TaskRecord
} from "./records.ts";
import type { ToolInput } from "./tool-schema.ts";

const loadChild = lazyImport(() => import("../child/run.ts"));

export type LaunchContext = {
  model: string | undefined;
  thinking: RunRecord["thinking"];
  cwd: string;
  trusted: boolean;
  parentSession: string | undefined;
};

export type Selection = {
  launch: LaunchContext;
  model: string;
  thinking: RunRecord["thinking"];
  launchArgs: string[];
};

function launchArgsDetails(launchArgs: string[]): Pick<ToolDetails, "launch_args"> {
  return launchArgs.length ? { launch_args: launchArgs } : {};
}

type DialogHandler = (
  request: RpcExtensionUIRequest,
  description: string,
  signal: AbortSignal
) => Promise<RpcExtensionUIResponse | undefined>;

export type CallHandlers = {
  signal?: AbortSignal;
  onChange(details: ToolDetails): void;
  onUIRequest: DialogHandler;
};

export type RunCall = CallHandlers & { request: ToolInput; selection: Selection };

export type RunReturn =
  | { kind: "background"; details: ToolDetails; usage: Usage | undefined; interrupted: boolean }
  | {
      kind: "result";
      details: ToolDetails;
      text: string;
      usage: Usage | undefined;
      interrupted: boolean;
    };

export type RunCompletion = {
  details: ToolDetails;
  text: string;
  outcome: ChildResult["outcome"];
  lateUsage?: LateUsage;
  dropped: boolean;
  callReturned: boolean;
};

export type RunEnd = RunCompletion & { stopError?: string };

type Ended = RunEnd & { result: ChildResult };

export type RunReport =
  | { kind: "spawned" }
  | { kind: "message"; message: ChildMessage }
  | { kind: "began"; record: TaskRecord; interrupted: boolean }
  | { kind: "changed" }
  | { kind: "event"; record: TaskRecord }
  | { kind: "promoted"; record?: TaskRecord }
  | { kind: "ended"; record?: TaskRecord }
  | { kind: "completed"; completion: RunCompletion };

export type RunHost = {
  config: Pick<SubagentsConfig, "maxDepth" | "maxConcurrent">;
  depth: number;
  invocation: PiInvocation;
  extension?: string;
  bindingId: string;
  parent: string | null;
  lifetime: AbortSignal;
  capacity: { acquire(signal?: AbortSignal): Promise<Slot> };
  owned(taskId: string): TaskRecord;
  append(type: string, data: unknown): void;
  warn(message: string): void;
  report(run: Run, report: RunReport): void;
};

type Resumed = { record: TaskRecord; lease: WriterLease };

function queuedDetails(
  request: ToolInput,
  { model, thinking, launchArgs }: Selection
): ToolDetails {
  return {
    ...(request.task_id === undefined ? {} : { task_id: request.task_id }),
    description: request.description,
    model: boundedText(model),
    thinking: boundedText(thinking),
    ...launchArgsDetails(launchArgs),
    background: request.background ?? false,
    delivery: request.delivery ?? "follow_up",
    state: "queued",
    started_at: Date.now(),
    ended_at: null,
    activity: "",
    usage: detailsUsage()
  };
}

function failure(details: ToolDetails, error: unknown, aborted: boolean): RunReturn {
  return {
    kind: "result",
    details: { ...details, state: aborted ? "cancelled" : "failed", ended_at: Date.now() },
    text: error instanceof Error ? error.message : "Subagent call failed",
    usage: undefined,
    interrupted: false
  };
}

async function resume(
  host: RunHost,
  taskId: string | undefined,
  cwd: string
): Promise<Resumed | undefined> {
  if (taskId === undefined) return;
  const record = host.owned(taskId);
  await checkSession(record, cwd);
  const lease = await WriterLease.acquire(record.session_file, [process.pid]);

  try {
    await checkSession(record, cwd);
    host.lifetime.throwIfAborted();
  } catch (error) {
    await lease.release().catch(() => {});
    throw error;
  }

  return { record, lease };
}

export class Run {
  readonly taskId: string;
  readonly child: ChildRun;
  readonly details: ToolDetails;
  private readonly runId = randomUUID();
  private readonly previous: TaskRecord | undefined;
  private lease: WriterLease | undefined;
  private readonly ended: Promise<Ended>;
  private record: TaskRecord | undefined;
  private started: TaskRecord | undefined;
  private usageStart: SessionStats | undefined;
  private model: ModelIdentity | undefined;
  private starting: Promise<void> = Promise.resolve();
  private promotion = Promise.withResolvers<void>();
  private dialogs = new AbortController();
  private reported: SessionStats | undefined;
  private drop = false;
  private callReturned = false;
  private finished = false;

  static async launch(host: RunHost, call: RunCall): Promise<RunReturn> {
    const { signal } = call;
    let open = true;
    let reservation: Slot | undefined;
    let resumed: Resumed | undefined;
    let run: Run | undefined;
    let details = queuedDetails(call.request, call.selection);

    const change = () => {
      if (!open || host.lifetime.aborted) return;

      try {
        call.onChange(details);
      } catch {}
    };

    const abort = () => {
      if (run && !run.callReturned) void run.terminate("Cancelled by turn abort");
    };

    try {
      change();
      const { ChildRun } = await loadChild();
      reservation = await host.capacity.acquire(signal);
      if (signal?.aborted) throw new Error("Cancelled by turn abort");
      resumed = await resume(host, call.request.task_id, call.selection.launch.cwd);
      if (signal?.aborted) throw new Error("Cancelled by turn abort");
      details = { ...details, state: "running", started_at: Date.now() };
      run = new Run(ChildRun, host, call, reservation, resumed, change);
      details = run.details;
      change();
      signal?.addEventListener("abort", abort, { once: true });

      return await run.returned();
    } catch (error) {
      if (run && !run.callReturned) await run.child.cancel("Cancelled after subagent call failure");

      return failure(details, error, signal?.aborted ?? false);
    } finally {
      open = false;
      signal?.removeEventListener("abort", abort);

      if (!run) {
        await resumed?.lease.release().catch(() => {});
        reservation?.();
      }
    }
  }

  private constructor(
    Child: typeof ChildRun,
    private readonly host: RunHost,
    private readonly call: RunCall,
    private readonly reservation: Slot,
    resumed: Resumed | undefined,
    private readonly change: () => void
  ) {
    if (host.lifetime.aborted) throw new Error("Subagent session ended");
    const {
      request,
      selection: { launch, model, thinking, launchArgs }
    } = call;
    const depth = host.depth + 1;
    this.previous = resumed?.record;
    this.lease = resumed?.lease;
    this.taskId = resumed?.record.task_id ?? randomUUID();
    this.details = {
      binding_id: host.bindingId,
      description: request.description,
      model,
      thinking,
      ...launchArgsDetails(launchArgs),
      background: request.background ?? false,
      delivery: request.delivery ?? "follow_up",
      state: "running",
      started_at: Date.now(),
      ended_at: null,
      activity: "",
      usage: detailsUsage()
    };
    this.child = new Child({
      invocation: host.invocation,
      cwd: launch.cwd,
      depth,
      model,
      thinking,
      launchArgs,
      trusted: launch.trusted,
      ...(launch.parentSession === undefined ? {} : { parentSession: launch.parentSession }),
      prompt: request.prompt,
      streamingBehavior: request.delivery === "steer" ? "steer" : "followUp",
      ...(host.extension === undefined ? {} : { extension: host.extension }),
      ...(resumed
        ? { sessionFile: resumed.record.session_file, sessionId: resumed.record.session_id }
        : { sessionName: request.description }),
      taskId: this.taskId,
      runId: this.runId,
      previousRunId: resumed?.record.run_id ?? null,
      shutdownGraceMs:
        STOP_GRACE_MS +
        Math.max(0, Math.min(host.config.maxDepth, host.config.maxConcurrent) - depth) *
          (STOP_GRACE_MS + KILL_GRACE_MS),
      onSpawn: async (pid) => {
        await resumed?.lease.add(pid);
      },
      onActivity: (activity) => this.activity(activity),
      onStart: (start) => {
        this.starting = this.begin(start);

        return this.starting;
      },
      onUIRequest: (request) => this.dialog(request)
    });
    this.child.events((event) => this.event(event));
    this.child.listen((message) => host.report(this, { kind: "message", message }));
    this.ended = this.child.done.then((result) => this.end(result));
    host.report(this, { kind: "spawned" });
    if (this.details.background) this.promotion.resolve();
  }

  get done(): Promise<RunEnd> {
    return this.ended;
  }

  promote(): void {
    if (this.host.lifetime.aborted || this.details.background || this.finished) return;
    this.details.background = true;
    let record: TaskRecord | undefined;

    if (this.record?.state === "active") {
      this.record = { ...this.record, background: true };
      record = this.record;
    }

    this.promotion.resolve();
    this.host.report(this, { kind: "promoted", ...(record ? { record } : {}) });
  }

  async input(prompt: string, delivery: ToolDetails["delivery"]): Promise<boolean> {
    return Boolean(await this.child.input(prompt, delivery === "steer" ? "steer" : "followUp"));
  }

  cancel(reason: string, { drop = false }: { drop?: boolean } = {}): Promise<RunEnd> {
    if (drop) this.drop = true;
    this.dialogs.abort();
    void this.child.cancel(reason);

    return this.done;
  }

  terminate(reason: string): Promise<RunEnd> {
    this.dialogs.abort();
    void this.child.terminate(reason);

    return this.done;
  }

  private async returned(): Promise<RunReturn> {
    const started = await this.child.started;
    const interrupted = started?.interrupted ?? false;
    const ended = started
      ? await Promise.race([this.ended, this.promotion.promise.then(() => undefined)])
      : await this.ended;

    if (!ended && started) {
      this.callReturned = true;
      const stats = await this.child.stats();
      this.reported = stats ?? started.usageStart;
      const usage = stats ? usageDifference(started.usageStart, stats) : undefined;

      return {
        kind: "background",
        details: {
          ...this.details,
          state: "running",
          ended_at: Date.now(),
          returned: "background",
          background: true,
          usage: detailsUsage(usage)
        },
        usage,
        interrupted
      };
    }

    const { result } = ended ?? (await this.ended);
    const usage =
      result.usageStart && result.usageEnd
        ? usageDifference(result.usageStart, result.usageEnd)
        : undefined;

    return {
      kind: "result",
      details: { ...this.details, usage: detailsUsage(usage) },
      text: result.text,
      usage,
      interrupted
    };
  }

  private async begin(start: ChildStart): Promise<void> {
    const { host, details } = this;
    const pid = this.child.connection.process.pid;
    if (pid === undefined) throw new Error("Subagent process has no PID");

    if (!this.lease) {
      await mkdir(dirname(start.sessionFile), { recursive: true });
      this.lease = await WriterLease.acquire(start.sessionFile, [process.pid, pid]);
    }

    host.lifetime.throwIfAborted();
    this.usageStart = start.usageStart;
    this.model = start.model;
    const {
      request: { description },
      selection: { model, thinking, launchArgs }
    } = this.call;
    const entry: RunRecord = {
      task_id: this.taskId,
      run_id: this.runId,
      previous_run_id: this.previous?.run_id ?? null,
      session_file: start.sessionFile,
      session_id: start.sessionId,
      description,
      model,
      thinking,
      launch_args: launchArgs,
      background: details.background,
      started_at: Date.now()
    };
    host.append(RUN_ENTRY, entry);
    details.task_id = this.taskId;
    const record = startRun(entry, host.parent, this.previous, {
      model: start.model ? `${start.model.provider}/${start.model.model}` : model,
      thinking: start.thinking,
      stats: start.usageStart
    });
    this.record = record;
    this.started = record;
    details.model = boundedText(record.model);
    details.thinking = boundedText(record.thinking);
    host.report(this, { kind: "began", record, interrupted: start.interrupted });
    this.change();
    host.report(this, { kind: "changed" });
  }

  private activity(activity: string): void {
    if (this.host.lifetime.aborted) return;
    this.details.activity = activity;
    this.change();
    this.host.report(this, { kind: "changed" });
  }

  private event(event: JsonAgentSessionEvent): void {
    const { record } = this;
    if (this.host.lifetime.aborted || record?.state !== "active") return;
    if (
      event.type !== "message_end" &&
      event.type !== "agent_settled" &&
      event.type !== "thinking_level_changed" &&
      event.type !== "compaction_end"
    )
      return;
    const next = applyEvent(record, event);
    const message = event.type === "message_end" ? event.message : undefined;
    if (message?.role === "assistant" && message.stopReason !== "error")
      this.model = { provider: message.provider, model: message.model };

    if (next !== record) {
      this.record = next;
      this.details.model = boundedText(next.model);
      this.details.thinking = boundedText(next.thinking);
    }

    this.host.report(this, { kind: "event", record: next });
  }

  private dialog(request: RpcExtensionUIRequest): void {
    const { lifetime } = this.host;
    if (lifetime.aborted) return;
    const { signal } = this.dialogs;
    const cancelled: RpcExtensionUIResponse = {
      type: "extension_ui_response",
      id: request.id,
      cancelled: true
    };
    void this.call
      .onUIRequest(request, this.call.request.description, signal)
      .then((response) => {
        if (lifetime.aborted || !response) return;

        return this.child.connection.respond(signal.aborted ? cancelled : response);
      })
      .catch(() => {
        if (lifetime.aborted) return;
        void this.child.connection.respond(cancelled).catch(() => {});
      });
  }

  private async end(result: ChildResult): Promise<Ended> {
    const { host, details } = this;
    this.dialogs.abort();
    await this.starting.catch(() => {});
    details.state = result.outcome;
    details.ended_at = Date.now();
    const usage =
      this.usageStart && result.usageEnd
        ? detailsUsage(usageDifference(this.usageStart, result.usageEnd))
        : undefined;
    details.usage = usage ?? detailsUsage();
    let finished: TaskRecord | undefined;

    if (this.record?.state === "active" && this.started) {
      const end = endRecord(this.record, result, usage, details.ended_at);
      finished = endRun(this.started, end);

      try {
        host.append(END_ENTRY, end);
      } catch {
        host.warn(
          `saving the end of task ${this.record.task_id} failed; it may show as cancelled after a restart`
        );
      }
    }

    await this.lease?.release().catch(() => {});
    if (finished) this.record = finished;
    this.finished = true;
    host.report(this, { kind: "ended", ...(finished ? { record: finished } : {}) });
    this.reservation();
    const late = lateUsage(this.reported, result.usageEnd, this.model);
    const completion: RunCompletion = {
      details: { ...details },
      text: result.text,
      outcome: result.outcome,
      ...(late ? { lateUsage: late } : {}),
      dropped: this.drop && result.outcome === "cancelled",
      callReturned: this.callReturned
    };
    host.report(this, { kind: "completed", completion });

    return {
      ...completion,
      ...(result.stopError === undefined ? {} : { stopError: result.stopError }),
      result
    };
  }
}
