import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

import { contentText, type AssistantMessage } from "@earendil-works/pi-ai";
import {
  truncateHead,
  type JsonAgentSessionEvent,
  type RpcCommand,
  type RpcExtensionUIRequest,
  type RpcResponse,
  type SessionStats
} from "@earendil-works/pi-coding-agent";
import { compactDisplayText } from "@pi-mono/libs/tui/terminal-text";
import { errorMessage } from "@pi-mono/utils/errors";

import {
  DEPTH_ENV,
  PROTOCOL_KEY,
  PROTOCOL_VERSION,
  STOP_GRACE_MS,
  TASK_ID_ENV
} from "../constants.ts";
import {
  childMessageSchema,
  decode,
  encode,
  type ChildCommands,
  type ChildMessage
} from "../coordination/protocol.ts";
import { firstLine } from "../result.ts";
import { ChildConnection, type ProcessExit } from "./connection.ts";
import type { PiInvocation } from "./invocation.ts";
import {
  drainOutput,
  forceStop,
  isAlive,
  processOptions,
  stopRemainingGroup,
  terminateTree
} from "./platform.ts";
import type { RpcRecord } from "./rpc-records.ts";
import { observeStopFailures } from "./stop-failures.ts";

type Begun = Extract<ChildMessage, { kind: "begun" }>;

type StreamingBehavior = NonNullable<Extract<RpcCommand, { type: "prompt" }>["streamingBehavior"]>;

const CLEANUP_SUMMARY_MAX = 256;

const REPLY_CUT = "The final reply exceeded the output limit and is incomplete";

const OUTPUT_INCOMPLETE = "Output can be incomplete: the supervisor closed it before EOF";

const STOP_REASONS: ReadonlySet<string> = new Set([
  "pending",
  "stop",
  "length",
  "toolUse",
  "error",
  "aborted",
  "deferred"
]);

export type ChildStart = {
  taskId: string;
  sessionId: string;
  sessionFile: string;
  interrupted: boolean;
  model?: ModelIdentity;
  thinking: string;
  usageStart: SessionStats;
};

export type ModelIdentity = { provider: string; model: string };

export type ChildResult = {
  outcome: "completed" | "failed" | "cancelled";
  text: string;
  usageStart?: SessionStats;
  usageEnd?: SessionStats;
  stopError?: string;
};

type ChildSelection = {
  model: string;
  thinking: string;
  launchArgs: readonly string[];
  trusted: boolean;
  extension?: string;
  sessionFile?: string;
};

type ChildOptions = ChildSelection & {
  invocation: PiInvocation;
  cwd: string;
  env?: NodeJS.ProcessEnv;
  depth: number;
  shutdownGraceMs?: number;
  parentSession?: string;
  sessionName?: string;
  prompt: string;
  streamingBehavior?: StreamingBehavior;
  taskId: string;
  runId: string;
  previousRunId: string | null;
  sessionId?: string;
  onSpawn?: (pid: number) => Promise<void>;
  onStart?: (start: ChildStart) => void | Promise<void>;
  onActivity?: (activity: string) => void;
  onUIRequest?: (request: RpcExtensionUIRequest) => void;
};

export class ChildRun {
  private ready = Promise.withResolvers<ChildStart | undefined>();
  readonly started = this.ready.promise;
  readonly connection: ChildConnection;
  readonly done: Promise<ChildResult>;
  private start: ChildStart | undefined;
  private begun = false;
  private replies = new Set<(message: ChildMessage) => boolean>();
  private usageEnd: SessionStats | undefined;
  private lastAssistant: AssistantMessage | undefined;
  private unknownStopReason: string | undefined;
  private reply = "";
  private earlier: string[] = [];
  private text = "";
  private activity = "";
  private step = "spawn";
  private failure: { step: string; message: string } | undefined;
  private stopError: string | undefined;
  private outputIncomplete = false;
  private cancellation: string | undefined;
  private initialised = false;
  private agentEnded = true;
  private settled = false;
  private epoch = 0;
  private collecting = false;
  private closing = false;
  private inputClosed = false;
  private stopping = false;
  private finished = false;
  private stopTimer: ReturnType<typeof setTimeout> | undefined;
  private forced: Promise<void> | undefined;
  private listeners = new Set<(message: ChildMessage) => void>();

  constructor(private readonly options: ChildOptions) {
    const args = [
      ...options.invocation.args,
      ...options.launchArgs,
      "--mode",
      "rpc",
      "--model",
      options.model,
      "--thinking",
      options.thinking,
      options.trusted ? "--approve" : "--no-approve"
    ];
    if (options.extension !== undefined) args.push("--extension", options.extension);
    if (options.sessionFile !== undefined) args.push("--session", options.sessionFile);
    const child = spawn(options.invocation.command, args, {
      cwd: options.cwd,
      env: {
        ...(options.env ?? process.env),
        [DEPTH_ENV]: String(options.depth),
        [TASK_ID_ENV]: options.taskId
      },
      ...processOptions(),
      stdio: "pipe",
      shell: false
    });
    this.connection = new ChildConnection(child);
    this.connection.subscribe((record) => this.observe(record));
    this.connection.onDrain(() => this.scheduleCollection());
    this.connection.onError((error) => this.fail(error));
    observeStopFailures(child.stderr, (message) =>
      this.stopFailed("descendant_stop", new Error(message))
    );
    child.once("exit", () => {
      this.forced ??= stopRemainingGroup(child, (error) => this.stopFailed("force_stop", error));
      if (this.forced) void this.closeOutput(child, this.forced);
    });
    this.done = this.connection.closed.then(async (exit) => {
      this.finished = true;
      this.ready.resolve(undefined);
      clearTimeout(this.stopTimer);
      this.setActivity("");
      await this.forced;

      return this.noteOutput(this.result(exit));
    });
    void this.launch().catch((error: unknown) => this.fail(error));
  }

  get cwd(): string {
    return this.options.cwd;
  }

  events(listener: (event: JsonAgentSessionEvent) => void): () => void {
    return this.connection.subscribe((record) => {
      if (record.type !== "response" && record.type !== "extension_ui_request") listener(record);
    });
  }

  cancel(reason: string): Promise<ChildResult> {
    if (!this.finished && this.cancellation === undefined) {
      this.cancellation = reason;
      this.stop();
    }

    return this.done;
  }

  terminate(reason: string): Promise<ChildResult> {
    if (!this.finished) {
      this.cancellation ??= reason;
      this.closing = true;
      clearTimeout(this.stopTimer);
      const stop = () =>
        terminateTree(this.connection.process, (error) => this.stopFailed("terminate_tree", error));
      if (process.platform === "win32") this.forced ??= stop();
      else void stop();
    }

    return this.done;
  }

  private async request(command: RpcCommand): Promise<Extract<RpcResponse, { success: true }>> {
    this.step = command.type;
    const response = await this.connection.request(command);
    if (!response.success) throw new Error(response.error);
    if (response.command !== command.type) throw new Error("Mismatched Pi RPC response");

    return response;
  }

  async stats(): Promise<SessionStats | undefined> {
    if (this.usageEnd) return this.usageEnd;

    try {
      const response = await this.connection.request({ type: "get_session_stats" });

      return response.success && response.command === "get_session_stats"
        ? response.data
        : undefined;
    } catch {
      return this.usageEnd;
    }
  }

  async input(message: string, streamingBehavior: StreamingBehavior) {
    if (this.closing || this.finished) return;
    this.epoch++;
    this.usageEnd = undefined;
    const response = await this.connection.request({ type: "prompt", message, streamingBehavior });
    if (!response.success) throw new Error(response.error);
    if (response.command !== "prompt") throw new Error("Mismatched child prompt response");

    return response.data.disposition;
  }

  listen(listener: (message: ChildMessage) => void): () => void {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  }

  async ask<Name extends keyof ChildCommands, T>(
    name: Name,
    payload: ChildCommands[Name],
    match: (message: ChildMessage) => T | undefined
  ): Promise<T | undefined> {
    let reply: T | undefined;

    const take = (message: ChildMessage) => {
      if (reply !== undefined) return false;
      reply = match(message);

      return reply !== undefined;
    };

    this.replies.add(take);

    try {
      if (!(await this.command(name, payload))) return;
      if (reply === undefined) throw new Error(`Subagent did not acknowledge ${name}`);

      return reply;
    } finally {
      this.replies.delete(take);
    }
  }

  async command<Name extends keyof ChildCommands>(
    name: Name,
    payload: ChildCommands[Name]
  ): Promise<boolean> {
    if (this.closing || this.finished) return false;
    const response = await this.connection.request({
      type: "prompt",
      message: `/subagents ${name} ${encode(payload)}`
    });
    if (!response.success) throw new Error(response.error);
    if (response.command !== "prompt" || response.data.disposition !== "handled")
      throw new Error("Subagent command was not handled");

    return true;
  }

  private async newSession(): Promise<void> {
    const response = await this.request({
      type: "new_session",
      ...(this.options.parentSession ? { parentSession: this.options.parentSession } : {})
    });

    if (response.command === "new_session" && response.data.cancelled) {
      throw new Error("Child cancelled new_session");
    }

    if (this.options.sessionName?.trim()) {
      await this.request({ type: "set_session_name", name: this.options.sessionName });
    }
  }

  private async begin(): Promise<Begun> {
    const commands = await this.request({ type: "get_commands" });
    if (
      commands.command !== "get_commands" ||
      !commands.data.commands.some(
        (command) => command.source === "extension" && command.name === "subagents"
      )
    )
      throw new Error("Child did not load pi-subagents");
    this.step = "begin";
    const reply = await this.ask(
      "begin",
      {
        version: PROTOCOL_VERSION,
        task_id: this.options.taskId,
        run_id: this.options.runId,
        previous_run_id: this.options.previousRunId
      },
      (message) =>
        (message.kind === "begun" || message.kind === "begin-failed") &&
        message.run_id === this.options.runId
          ? message
          : undefined
    );
    if (!reply) throw new Error("Subagent launch cancelled");
    if (reply.kind === "begin-failed") throw new Error(reply.error);

    return reply;
  }

  private async launch(): Promise<void> {
    const pid = this.connection.process.pid;
    if (pid !== undefined) await this.options.onSpawn?.(pid);
    if (this.options.previousRunId === null) await this.newSession();

    const state = await this.request({ type: "get_state" });

    if (state.command !== "get_state" || !state.data.sessionFile) {
      throw new Error("Child has no session file");
    }

    if (this.options.sessionId !== undefined && state.data.sessionId !== this.options.sessionId)
      throw new Error("Subagent session identity does not match its task");
    const begun = await this.begin();
    if (this.closing) return;
    const usage = await this.request({ type: "get_session_stats" });
    if (usage.command !== "get_session_stats") throw new Error("Missing child usage");
    this.start = {
      taskId: this.options.taskId,
      sessionId: begun.session_id,
      sessionFile: begun.session_file,
      interrupted: begun.interrupted,
      ...(state.data.model
        ? { model: { provider: state.data.model.provider, model: state.data.model.id } }
        : {}),
      thinking: state.data.thinkingLevel,
      usageStart: usage.data
    };
    this.step = "on_start";
    await this.options.onStart?.(this.start);
    if (!this.acceptingInput()) return;
    this.ready.resolve(this.start);
    const response = await this.request({
      type: "prompt",
      message: this.options.prompt,
      streamingBehavior: this.options.streamingBehavior ?? "followUp"
    });
    this.initialised = true;

    if (
      response.command === "prompt" &&
      response.data.disposition === "handled" &&
      this.epoch === 0
    ) {
      this.settled = true;
    }

    this.step = "agent_settled";
    this.scheduleCollection();
  }

  private acceptingInput(): boolean {
    return !this.closing && !this.finished;
  }

  private observe(record: RpcRecord): void {
    if (record.type === "response") {
      if (record.success && record.command === "prompt" && record.data.disposition === "started") {
        this.agentEnded = false;
        this.settled = false;
        this.epoch++;
      }

      return;
    }

    if (record.type === "extension_ui_request") {
      if (record.method === "setStatus" && record.statusKey === PROTOCOL_KEY) {
        const message =
          record.statusText === undefined
            ? undefined
            : decode(childMessageSchema, record.statusText);
        if (message) this.message(message);
      } else this.options.onUIRequest?.(record);

      return;
    }

    this.observeEvent(record);
  }

  private message(message: ChildMessage): void {
    if (this.finished) return;

    for (const take of this.replies) {
      if (!take(message)) continue;
      if (message.kind === "begun") this.begun = true;

      return;
    }

    if (
      this.begun &&
      message.kind !== "begun" &&
      message.kind !== "begin-failed" &&
      message.kind !== "control-reply"
    )
      for (const listener of this.listeners) listener(message);
  }

  private observeEvent(event: JsonAgentSessionEvent): void {
    if (event.type === "agent_start") {
      this.agentEnded = false;
      this.settled = false;
      this.epoch++;
      this.setActivity("");
    } else if (event.type === "agent_end") {
      this.agentEnded = true;
      if (this.closing) this.statsAndClose();
    } else if (event.type === "agent_settled") {
      this.settled = true;
      this.epoch++;
    } else if (event.type === "message_end" && event.message.role === "assistant") {
      this.lastAssistant = event.message;
      if (!STOP_REASONS.has(event.message.stopReason))
        this.unknownStopReason ??= event.message.stopReason;
      this.reply = contentText(event.message.content, "").trim();
    } else if (event.type === "message_end" && event.message.role === "user") {
      if (this.reply && this.lastAssistant?.stopReason === "stop") this.earlier.push(this.reply);
      this.reply = "";
    } else if (event.type === "tool_execution_start" && !event.parentToolCallId) {
      this.setActivity(
        truncateHead(compactDisplayText(event.toolName), { maxBytes: 2048, maxLines: 1 }).content
      );
    }
  }

  private setActivity(activity: string): void {
    if (activity === this.activity) return;
    this.activity = activity;
    this.options.onActivity?.(activity);
  }

  private scheduleCollection(): void {
    queueMicrotask(() => {
      if (
        this.initialised &&
        this.settled &&
        !this.collecting &&
        !this.closing &&
        this.connection.pendingCount === 0
      ) {
        void this.collect().catch((error: unknown) => this.fail(error));
      }
    });
  }

  private async collect(): Promise<void> {
    this.collecting = true;
    const epoch = this.epoch;

    try {
      const usage = await this.request({ type: "get_session_stats" });

      if (
        this.settled &&
        this.epoch === epoch &&
        this.connection.pendingCount === 0 &&
        !this.closing
      ) {
        this.text = [...this.earlier, this.reply].filter(Boolean).join("\n\n");
        if (usage.command === "get_session_stats") this.usageEnd = usage.data;
        this.closeInput();
      }
    } finally {
      this.collecting = false;
      this.scheduleCollection();
    }
  }

  private fail(error: unknown): void {
    if (this.finished || this.failure || this.cancellation !== undefined) return;
    this.failure = {
      step: this.step,
      message: errorMessage(error)
    };
    this.stop();
  }

  private stop(): void {
    this.closing = true;
    if (this.stopTimer !== undefined || this.finished) return;

    void this.connection.request({ type: "clear_queue" }).catch(() => {});
    void this.connection.request({ type: "abort" }).then(
      () => this.statsAndClose(),
      () => this.closeInput()
    );
    if (this.agentEnded) this.statsAndClose();
    this.scheduleStop();
  }

  private statsAndClose(): void {
    if (this.stopping || this.inputClosed || this.finished) return;
    this.stopping = true;
    void this.connection
      .request({ type: "get_session_stats" })
      .then((response) => {
        if (response.success && response.command === "get_session_stats")
          this.usageEnd ??= response.data;
      })
      .catch(() => {})
      .finally(() => this.closeInput());
  }

  private closeInput(): void {
    this.closing = true;
    if (this.inputClosed || this.finished) return;
    this.inputClosed = true;
    this.step = "close_stdin";
    this.connection.closeInput();
    this.scheduleStop();
  }

  private scheduleStop(): void {
    if (this.stopTimer !== undefined || this.finished) return;
    this.stopTimer = setTimeout(() => {
      if (!isAlive(this.connection.process)) return;
      this.closeInput();
      this.forced = forceStop(this.connection.process, (error) =>
        this.stopFailed("force_stop", error)
      );
    }, this.options.shutdownGraceMs ?? STOP_GRACE_MS);
  }

  private async closeOutput(
    child: ChildProcessWithoutNullStreams,
    stop: Promise<void>
  ): Promise<void> {
    await stop;
    this.outputIncomplete = !(await drainOutput(
      [child.stdout, child.stderr],
      () => child.stdout.closed && child.stderr.closed
    ));
    child.stdout.destroy();
    child.stderr.destroy();
  }

  private stopFailed(step: string, error: Error): void {
    this.failure ??= { step, message: error.message };
    this.stopError ??= `${step} failed: ${error.message}`;
  }

  private result(exit: ProcessExit): ChildResult {
    const { stopError } = this;
    const common = {
      ...(this.start ? { usageStart: this.start.usageStart } : {}),
      ...(this.start && this.usageEnd ? { usageEnd: this.usageEnd } : {}),
      ...(stopError ? { stopError } : {})
    };

    if (this.cancellation !== undefined) {
      return {
        ...common,
        outcome: "cancelled",
        text: stopError ? `${this.cancellation}; ${stopError}` : this.cancellation
      };
    }

    if (this.failure || !this.closing || exit.code !== 0 || exit.error)
      return { ...common, outcome: "failed", text: this.failedText(exit) };

    const modelError = this.modelError();
    if (modelError !== undefined) return { ...common, outcome: "failed", text: modelError };

    if (this.lastAssistant?.stopReason === "aborted") {
      return {
        ...common,
        outcome: "cancelled",
        text: this.lastAssistant.errorMessage ?? "Child model cancelled"
      };
    }

    if (this.lastAssistant?.stopReason === "length")
      return { ...common, outcome: "failed", text: `${REPLY_CUT}\n\n${this.text}`.trimEnd() };

    return { ...common, outcome: "completed", text: this.text };
  }

  private modelError(): string | undefined {
    const message = this.lastAssistant;
    if (message?.stopReason === "error") return message.errorMessage ?? "Child model failed";
    if (this.unknownStopReason !== undefined)
      return `Child model stopped with an unknown reason: ${this.unknownStopReason}`;

    return undefined;
  }

  private noteOutput(result: ChildResult): ChildResult {
    if (!this.outputIncomplete) return result;
    if (result.outcome !== "completed")
      return { ...result, text: `${OUTPUT_INCOMPLETE}; ${result.text}` };

    return { ...result, outcome: "failed", text: `${OUTPUT_INCOMPLETE}\n${result.text}`.trimEnd() };
  }

  private failedText(exit: ProcessExit): string {
    const failed = this.failure ?? {
      step: this.step,
      message: exit.error?.message ?? "Child exited before completion"
    };
    const error = `${failed.step} failed (exit code ${exit.code}, signal ${exit.signal}): ${failed.message}`;
    const { stopError } = this;
    if (!stopError || stopError === `${failed.step} failed: ${failed.message}`)
      return `${error}\n${this.connection.stderrTail}`.trimEnd();
    const summary = firstLine(stopError, CLEANUP_SUMMARY_MAX);
    const full = summary === stopError ? "" : `\n${stopError}`;

    return `${summary}; ${error}${full}\n${this.connection.stderrTail}`.trimEnd();
  }
}
