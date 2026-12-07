import type { SessionEntry, UsageRecord } from "@earendil-works/pi-coding-agent";

import { ResultSource, taskResultMessage } from "../background-result.ts";
import type { PiInvocation } from "../child/invocation.ts";
import { forwardStopFailures } from "../child/stop-failures.ts";
import type { SubagentsConfig } from "../config.ts";
import {
  errorText,
  type ChildMessage,
  type Control,
  type SlotReply
} from "../coordination/protocol.ts";
import { Relay } from "../coordination/relay.ts";
import type { ToolDetails } from "../details.ts";
import type { RunConnection } from "../history/reader.ts";
import { boundedText } from "../result.ts";
import type { TaskRecord } from "./records.ts";
import { Route, type Cancelled } from "./route.ts";
import {
  Run,
  type CallHandlers,
  type LaunchContext,
  type RunHost,
  type RunReport,
  type RunReturn,
  type Selection
} from "./run.ts";
import { applyTemplate } from "./templates.ts";
import { checkLaunchArgs, type ToolInput } from "./tool-schema.ts";
import { TaskTree } from "./tree.ts";

export type TaskEvent =
  | { kind: "changed" }
  | { kind: "run"; record: TaskRecord; run: RunConnection };

export const INTERRUPTED_WARNING =
  "The resumed history ends with an incomplete tool cycle. Old calls are not replayed automatically. Completed effects remain; the model can request the operation again.";

export type Submission = { kind: "input"; details: ToolDetails } | RunReturn;

export class Tasks {
  private readonly relay: Relay;
  private readonly parent: string | null;
  readonly tree: TaskTree;
  private lifetime = new AbortController();
  private readonly host: RunHost;
  private readonly live = new Map<string, Run>();
  private readonly route: Route;
  private processes = new Set<Run>();
  private claimed = new Set<string>();
  private listeners = new Set<(event: TaskEvent) => void>();
  private closed = false;
  readonly results = new ResultSource(
    () =>
      !this.closed &&
      this.tree.direct().some((record) => record.state === "active" && record.background)
  );
  readonly bindingId: string;

  get activeBinding(): boolean {
    return !this.closed;
  }

  constructor(
    private config: SubagentsConfig,
    entries: readonly SessionEntry[],
    private options: {
      depth: number;
      sessionId: string;
      taskId?: string;
      invocation: PiInvocation;
      launch(): LaunchContext;
      extension?: string;
      warn(message: string): void;
      append(type: string, data: unknown): void;
      appendUsage(record: UsageRecord): void;
      send?(message: ChildMessage): void;
    }
  ) {
    this.bindingId = options.sessionId;
    this.parent = options.depth === 0 ? null : (options.taskId ?? null);
    this.tree = new TaskTree(entries, this.parent, (publish) => {
      this.changed();
      if (publish) this.relay.publish(publish.record, publish.urgency);
    });
    this.relay = new Relay(
      {
        self: this.parent ?? undefined,
        send: (message) => this.send(message),
        reply: async (child, message) => this.reply(child, message)
      },
      this.tree,
      { maxConcurrent: config.maxConcurrent, maxQueued: config.maxQueued }
    );
    this.host = {
      config,
      depth: options.depth,
      invocation: options.invocation,
      ...(options.extension === undefined ? {} : { extension: options.extension }),
      bindingId: this.bindingId,
      parent: this.parent,
      lifetime: this.lifetime.signal,
      capacity: this.relay,
      owned: (taskId) => this.owned(taskId),
      append: (type, data) => this.options.append(type, data),
      appendUsage: (record) => this.options.appendUsage(record),
      warn: (message) => this.warn(message),
      report: (run, report) => this.report(run, report)
    };
    this.route = new Route({
      bindingId: this.bindingId,
      lifetime: this.lifetime.signal,
      live: this.live,
      owned: (taskId) => this.owned(taskId),
      belongsTo: (parent, taskId) => this.tree.belongsTo(parent, taskId)
    });
  }

  subscribe(listener: (event: TaskEvent) => void): () => void {
    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: TaskEvent): void {
    if (this.closed) return;

    for (const listener of this.listeners) listener(event);
  }

  private changed(): void {
    this.emit({ kind: "changed" });
  }

  activity(taskId: string): string {
    return this.live.get(taskId)?.details.activity ?? "";
  }

  async submit(call: ToolInput, handlers: CallHandlers): Promise<Submission> {
    if (handlers.signal?.aborted) throw new Error("Cancelled by turn abort");
    const expanded = applyTemplate(call, this.config.templates);
    const request = { ...expanded, description: boundedText(expanded.description) };

    if (request.task_id !== undefined) {
      const delivery = request.delivery ?? "follow_up";
      const details = await this.route.input(request.task_id, request.prompt, delivery);
      if (details) return { kind: "input", details };
    }

    const selection = this.selection(request);
    const unclaim = this.claim(request.task_id);

    try {
      return await Run.launch(this.host, { ...handlers, request, selection });
    } finally {
      unclaim();
    }
  }

  private selection(request: ToolInput): Selection {
    const launch = this.options.launch();
    const previous = request.task_id === undefined ? undefined : this.owned(request.task_id);
    const model = request.model ?? previous?.requested_model ?? launch.model;
    if (model === undefined) throw new Error("Select a model before launching a subagent");
    if (model === "--agent-dir")
      throw new Error(
        "model cannot be --agent-dir: Pi would read it and the next argument as an agent directory"
      );
    const thinking = request.thinking ?? previous?.requested_thinking ?? launch.thinking;
    const launchArgs = request.launch_args ?? previous?.requested_launch_args ?? [];
    checkLaunchArgs(launchArgs);

    return { launch, model, thinking, launchArgs };
  }

  private claim(taskId?: string): () => void {
    if (this.closed) throw new Error("Subagent session ended");

    if (taskId === undefined) return () => {};

    const record = this.owned(taskId);
    if (record.state === "active" || this.claimed.has(taskId))
      throw new Error("Task is active or already waiting to resume");
    if (record.parent_task_id !== this.parent) throw new Error("Only direct tasks can be resumed");
    this.claimed.add(taskId);

    return () => {
      this.claimed.delete(taskId);
    };
  }

  async control(value: Control): Promise<void> {
    let reply: ChildMessage;

    try {
      if (this.closed) throw new Error("Subagent session ended");

      if (value.kind === "abort") {
        const { record } = await this.route.cancel(value.task_id, value.reason, { drop: false });
        reply = { kind: "control-reply", request_id: value.request_id, record };
      } else if (value.kind === "background") {
        const record = await this.route.promote(value.task_id);
        reply = { kind: "control-reply", request_id: value.request_id, record };
      } else {
        const details = await this.route.input(value.task_id, value.prompt, value.delivery);
        if (!details) throw new Error("Task is inactive");
        reply = { kind: "control-reply", request_id: value.request_id, details };
      }
    } catch (error) {
      reply = {
        kind: "control-reply",
        request_id: value.request_id,
        error: errorText(error, "Subagent control failed")
      };
    }

    this.send(reply);
  }

  slot(reply: SlotReply): Promise<void> {
    return this.relay.reply(reply);
  }

  private warn = (message: string): void => {
    if (this.activeBinding) this.options.warn(message);
  };

  private report(run: Run, report: RunReport): void {
    const { taskId } = run;

    switch (report.kind) {
      case "spawned":
        this.processes.add(run);
        break;
      case "message":
        this.relay.receive(taskId, report.message);
        break;
      case "began":
        this.live.set(taskId, run);
        this.tree.update(report.record, "immediate");
        this.emit({ kind: "run", record: report.record, run: run.child });
        if (report.interrupted) this.warn(INTERRUPTED_WARNING);
        break;
      case "changed":
        this.changed();
        break;
      case "event":
        this.tree.update(report.record, "debounced");
        break;
      case "promoted":
        if (report.record) this.tree.update(report.record, "immediate");
        else this.changed();
        break;
      case "ended":
        if (report.record) {
          this.live.delete(taskId);
          this.relay.exited(taskId);
          this.tree.end(report.record);
        }

        this.processes.delete(run);
        break;

      case "completed": {
        const { completion } = report;
        if (this.closed) break;
        this.results.publish(
          completion.callReturned && !completion.dropped
            ? { kind: "result", message: taskResultMessage(completion), survivesChange: false }
            : { kind: "changed" }
        );
      }
    }
  }

  private send(message: ChildMessage): void {
    if (!this.options.send) throw new Error("Subagent supervisor is unavailable");
    this.options.send(message);
  }

  private async reply(child: string, message: SlotReply): Promise<void> {
    const run = this.live.get(child);
    if (!run || !(await run.child.command("slot", message)))
      throw new Error("Subagent process has exited");
  }

  abort(
    taskId: string,
    { reason = "Cancelled by user", drop = false }: { reason?: string; drop?: boolean } = {}
  ): Promise<Cancelled> {
    return this.route.cancel(taskId, reason, { drop });
  }

  async background(taskId?: string): Promise<TaskRecord[]> {
    if (taskId === undefined) {
      if (this.options.depth !== 0) throw new Error("A task ID is required in a child supervisor");
      for (const run of this.processes) run.promote();

      return this.tree.list().filter((record) => this.live.has(record.task_id));
    }

    return [await this.route.promote(taskId)];
  }

  invalidate(): void {
    this.closed = true;
    this.lifetime.abort(new Error("Subagent session ended"));
    this.relay.invalidate();
    this.tree.close();
  }

  async shutdown(immediate = false): Promise<void> {
    this.invalidate();
    const runs = [...this.processes];

    for (const run of runs) {
      if (immediate) void run.terminate("Cancelled by session navigation");
      else void run.cancel("Cancelled by session shutdown");
    }

    const failures = await Promise.all(
      runs.map(async (run) => {
        const { stopError } = await run.done;

        return stopError ? [`task ${run.details.task_id}: ${stopError}`] : [];
      })
    );
    this.relay.shutdown();
    this.listeners.clear();
    const failed = failures.flat();
    if (!failed.length) return;

    if (this.options.depth > 0) await forwardStopFailures(failed);
    throw new Error(`Task cleanup failed: ${failed.join("; ")}`);
  }

  find(taskId: string): TaskRecord | undefined {
    return this.closed ? undefined : this.tree.find(taskId);
  }

  owned(taskId: string): TaskRecord {
    if (this.closed) throw new Error("Subagent session ended");

    return this.tree.owned(taskId);
  }
}
