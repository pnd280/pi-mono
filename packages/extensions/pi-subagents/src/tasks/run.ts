import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { dirname } from "node:path";

import type {
  JsonAgentSessionEvent,
  RpcExtensionUIRequest,
  RpcExtensionUIResponse,
  SessionStats,
  UsageRecord
} from "@earendil-works/pi-coding-agent";
import { lazyImport } from "@pi-mono/libs/lazy-import";
import { errorMessage } from "@pi-mono/utils/errors";

import type { PiInvocation } from "../child/invocation.ts";
import type { ChildResult, ChildRun, ChildStart, ModelIdentity } from "../child/run.ts";
import type { SubagentsConfig } from "../config.ts";
import { END_ENTRY, KILL_GRACE_MS, RUN_ENTRY } from "../constants.ts";
import type { ToolDetails } from "../contract.ts";
import type { ToolInput } from "../contract.ts";
import type { ChildMessage } from "../coordination/protocol.ts";
import { WriterLease } from "../history/lease.ts";
import { createSession, type NewSession } from "../history/session-file.ts";
import { checkSession } from "../history/sessions.ts";
import { boundedText, detailsUsage, runUsage, usageDifference } from "../result.ts";
import type { Slot } from "./capacity.ts";
import {
  applyEvent,
  endRecord,
  endRun,
  physicalModel,
  startRun,
  type RunRecord,
  type TaskRecord
} from "./records.ts";

const loadChild = lazyImport(() => import("../child/run.ts"));

const STOP_GRACE_MS = 5_000;

export type LaunchContext = {
  model: string | undefined;
  thinking: RunRecord["thinking"];
  cwd: string;
  trusted: boolean;
  parentSession: string | undefined;
  sessionDir: string;
};

export type Selection = {
  launch: LaunchContext;
  model: string;
  thinking: RunRecord["thinking"];
  launchArgs: string[];
};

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

type RunCall = CallHandlers & { request: ToolInput; selection: Selection };

export type RunReturn =
  | { kind: "background"; details: ToolDetails; notices: string[]; interrupted: boolean }
  | {
      kind: "result";
      details: ToolDetails;
      text: string;
      notices: string[];
      interrupted: boolean;
    };

type RunCompletion = {
  details: ToolDetails;
  text: string;
  notices: string[];
  outcome: ChildResult["outcome"];
  dropped: boolean;
  callReturned: boolean;
};

export type RunReport =
  | { kind: "spawned" }
  | { kind: "message"; message: ChildMessage }
  | { kind: "began"; record: TaskRecord; interrupted: boolean }
  | { kind: "update"; record?: TaskRecord | undefined; urgency?: "debounced" }
  | { kind: "ended"; record: TaskRecord | undefined }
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
  appendUsage(record: UsageRecord): void;
  warn(message: string): void;
  report(run: Run, report: RunReport): void;
};

type Resumed = { record: TaskRecord; lease: WriterLease };

function failure(
  details: ToolDetails,
  error: unknown,
  aborted: boolean,
  run: Run | undefined
): RunReturn {
  return {
    kind: "result",
    details: { ...details, state: aborted ? "cancelled" : "failed", ended_at: Date.now() },
    text: error instanceof Error ? error.message : "Subagent call failed",
    notices: run?.child.notices ?? [],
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

async function create({ launch, launchArgs }: Selection): Promise<NewSession | undefined> {
  const { cwd, sessionDir, parentSession } = launch;
  if (parentSession === undefined) return;

  return createSession({ cwd, launchArgs, sessionDir, parentSession });
}

async function abandon(resumed?: Resumed, created?: NewSession): Promise<void> {
  await resumed?.lease.release().catch(() => {});
  if (created) await rm(created.file, { force: true }).catch(() => {});
}

export class Run {
  readonly taskId: string;
  readonly child: ChildRun;
  usageError: string | undefined;
  private readonly runId = randomUUID();
  private readonly previous: TaskRecord | undefined;
  private lease: WriterLease | undefined;
  readonly done: Promise<ChildResult>;
  private record: TaskRecord | undefined;
  private started: TaskRecord | undefined;
  private usageStart: SessionStats | undefined;
  private model: ModelIdentity | undefined;
  private starting: Promise<void> = Promise.resolve();
  private promotion = Promise.withResolvers<void>();
  private dialogs = new AbortController();
  private unrecorded: string | undefined;
  private drop = false;
  private callReturned = false;
  private finished = false;

  static async launch(host: RunHost, call: RunCall): Promise<RunReturn> {
    const { signal, request, selection } = call;
    let open = true;
    let reservation: Slot | undefined;
    let resumed: Resumed | undefined;
    let created: NewSession | undefined;
    let run: Run | undefined;
    let details: ToolDetails = {
      ...(request.task_id === undefined ? {} : { task_id: request.task_id }),
      binding_id: host.bindingId,
      description: request.description,
      model: boundedText(selection.model),
      thinking: boundedText(selection.thinking),
      ...(selection.launchArgs.length ? { launch_args: selection.launchArgs } : {}),
      background: request.background ?? false,
      delivery: request.delivery ?? "follow_up",
      state: "queued",
      started_at: Date.now(),
      ended_at: null,
      activity: "",
      usage: detailsUsage()
    };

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
      resumed = await resume(host, request.task_id, selection.launch.cwd);
      if (!resumed) created = await create(selection);
      if (signal?.aborted) throw new Error("Cancelled by turn abort");
      details = { ...details, state: "running", started_at: Date.now() };
      run = new Run(ChildRun, host, call, reservation, resumed, created, details, change);
      change();
      signal?.addEventListener("abort", abort, { once: true });

      return await run.returned();
    } catch (error) {
      if (run && !run.callReturned) await run.child.cancel("Cancelled after subagent call failure");

      return failure(details, error, signal?.aborted ?? false, run);
    } finally {
      open = false;
      signal?.removeEventListener("abort", abort);

      if (!run) {
        await abandon(resumed, created);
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
    created: NewSession | undefined,
    readonly details: ToolDetails,
    private readonly change: () => void
  ) {
    if (host.lifetime.aborted) throw new Error("Subagent session ended");
    const {
      request,
      selection: { launch, model, thinking, launchArgs }
    } = call;
    const depth = host.depth + 1;
    const session = resumed
      ? { file: resumed.record.session_file, id: resumed.record.session_id }
      : created;
    this.unrecorded = created?.file;
    this.previous = resumed?.record;
    this.lease = resumed?.lease;
    this.taskId = resumed?.record.task_id ?? randomUUID();
    this.child = new Child({
      invocation: host.invocation,
      cwd: launch.cwd,
      depth,
      model,
      thinking,
      launchArgs,
      trusted: launch.trusted,
      prompt: request.prompt,
      streamingBehavior: request.delivery === "steer" ? "steer" : "followUp",
      ...(host.extension === undefined ? {} : { extension: host.extension }),
      ...(session ? { sessionFile: session.file, sessionId: session.id } : {}),
      ...(resumed ? {} : { sessionName: request.description }),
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
    this.done = this.child.done.then((result) => this.end(result));
    host.report(this, { kind: "spawned" });
    if (this.details.background) this.promotion.resolve();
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
    this.host.report(this, { kind: "update", record });
  }

  async input(prompt: string, delivery: ToolDetails["delivery"]): Promise<boolean> {
    return Boolean(await this.child.input(prompt, delivery === "steer" ? "steer" : "followUp"));
  }

  cancel(reason: string, { drop = false }: { drop?: boolean } = {}): Promise<ChildResult> {
    if (drop) this.drop = true;
    this.dialogs.abort();
    void this.child.cancel(reason);

    return this.done;
  }

  terminate(reason: string): Promise<ChildResult> {
    this.dialogs.abort();
    void this.child.terminate(reason);

    return this.done;
  }

  private async returned(): Promise<RunReturn> {
    const started = await this.child.started;
    const interrupted = started?.interrupted ?? false;
    const ended = started
      ? await Promise.race([this.done, this.promotion.promise.then(() => undefined)])
      : await this.done;

    if (!ended && started) {
      this.callReturned = true;
      const stats = await this.child.stats();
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
        notices: this.child.notices,
        interrupted
      };
    }

    const result = ended ?? (await this.done);
    const usage =
      result.usageStart && result.usageEnd
        ? usageDifference(result.usageStart, result.usageEnd)
        : undefined;

    return {
      kind: "result",
      details: { ...this.details, usage: detailsUsage(usage) },
      text: result.text,
      notices: result.notices,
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
    this.unrecorded = undefined;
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
    host.report(this, { kind: "update" });
  }

  private activity(activity: string): void {
    if (this.host.lifetime.aborted) return;
    this.details.activity = activity;
    this.change();
    this.host.report(this, { kind: "update" });
  }

  private event(event: JsonAgentSessionEvent): void {
    const message = event.type === "message_end" ? event.message : undefined;
    if (message?.role === "assistant" && message.stopReason !== "error")
      this.model = { provider: message.provider, model: physicalModel(message) };
    const { record } = this;
    if (this.host.lifetime.aborted || record?.state !== "active") return;
    if (
      event.type !== "message_end" &&
      event.type !== "agent_settled" &&
      event.type !== "thinking_level_changed" &&
      event.type !== "compaction_end" &&
      event.type !== "entry_appended"
    )
      return;
    const next = applyEvent(record, event);

    if (next !== record) {
      this.record = next;
      this.details.model = boundedText(next.model);
      this.details.thinking = boundedText(next.thinking);
    }

    this.host.report(this, { kind: "update", record: next, urgency: "debounced" });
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

  private async end(result: ChildResult): Promise<ChildResult> {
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
    const spent = runUsage(
      this.usageStart,
      result.usageEnd,
      this.model,
      this.call.request.description
    );

    if (spent)
      try {
        host.appendUsage(spent);
      } catch (error) {
        this.usageError = errorMessage(error);
        host.warn(`saving the usage of task ${this.taskId} failed; session totals may omit it`);
      }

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
    if (this.unrecorded !== undefined) await rm(this.unrecorded, { force: true }).catch(() => {});
    if (finished) this.record = finished;
    this.finished = true;
    host.report(this, { kind: "ended", record: finished });
    this.reservation();
    host.report(this, {
      kind: "completed",
      completion: {
        details: { ...details },
        text: result.text,
        notices: result.notices,
        outcome: result.outcome,
        dropped: this.drop && result.outcome === "cancelled",
        callReturned: this.callReturned
      }
    });

    return result;
  }
}
