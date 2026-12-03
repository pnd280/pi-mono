import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { constants, homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  createBashToolDefinition,
  DEFAULT_MAX_BYTES,
  type BashOperations,
  type ExtensionToolContext,
  type SessionEntry
} from "@earendil-works/pi-coding-agent";
import { errorMessage } from "@pi-mono/utils/errors";
import { expandHomePath, windowsDrivePath } from "@pi-mono/utils/paths";
import { z } from "zod";

import { jobResultMessage, ResultSource } from "../background-result.ts";
import { processDepth } from "../child/depth.ts";
import { killGroupSync } from "../child/platform.ts";
import { forwardStopFailures } from "../child/stop-failures.ts";
import { JOB_END_ENTRY, JOB_ENTRY } from "../constants.ts";
import type { JobDetails, JobRecord } from "../details.ts";
import { boundedText, firstLine } from "../result.ts";
import { formatLogTail, JobLog } from "./log.ts";
import { jobOperations } from "./process.ts";
import {
  hasJobStart,
  jobHistory,
  stoppedJob,
  type JobEndEntry,
  type JobEntry,
  type JobInput
} from "./records.ts";

const JOB_LOG_PREFIX = "pi-job-";

const MAX_PENDING_LOG_BYTES = 16 * 1024 * 1024;

type ShellOptions = { shellPath?: string; commandPrefix?: string };

type LiveJob = {
  controller: AbortController;
  log: JobLog;
  output: Buffer;
  clipped: boolean;
  stopError?: Error;
  drop: boolean;
  hold: boolean;
  writeError?: Error;
  done: Promise<JobRecord>;
};

type Ended = Pick<JobEndEntry, "outcome" | "exit_code" | "error"> & {
  stated?: true;
};

export function shellOptions(
  settings: { shellPath?: unknown; shellCommandPrefix?: unknown },
  home = homedir()
): ShellOptions {
  const { shellPath, shellCommandPrefix } = settings;
  let path = typeof shellPath === "string" && shellPath ? shellPath : undefined;
  if (path && process.platform === "win32") path = windowsDrivePath(path);
  if (path) path = expandHomePath(path, home);
  if (path?.startsWith("file://")) path = fileURLToPath(path);

  return {
    ...(path ? { shellPath: path } : {}),
    ...(typeof shellCommandPrefix === "string" && shellCommandPrefix
      ? { commandPrefix: shellCommandPrefix }
      : {})
  };
}

function exitSignal(code: number): string | undefined {
  return code > 128
    ? Object.entries(constants.signals).find(([, number]) => number === code - 128)?.[0]
    : undefined;
}

const exitSchema = z.object({ exit_code: z.number() });

const TIMEOUT = /Command timed out after (\S+) seconds$/;

const ABORTED = /Command aborted$/;

function writeFailure(live: Omit<LiveJob, "done">, exit_code: number | null): Ended | undefined {
  return live.writeError
    ? { outcome: "failed", exit_code, error: `Log file write failed: ${live.writeError.message}` }
    : undefined;
}

function exited(live: Omit<LiveJob, "done">, code: number): Ended {
  if (code === 0) return writeFailure(live, 0) ?? { outcome: "completed", exit_code: 0 };
  const signal = exitSignal(code);

  return (
    writeFailure(live, code) ??
    (signal
      ? { outcome: "failed", exit_code: code, error: `exit code ${code} (${signal})` }
      : { outcome: "failed", exit_code: code, error: `exit code ${code}`, stated: true })
  );
}

function thrown(live: Omit<LiveJob, "done">, text: string): Ended {
  const failure = writeFailure(live, null);
  if (failure) return failure;
  const timeout = TIMEOUT.exec(text)?.[1];
  if (timeout)
    return {
      outcome: "failed",
      exit_code: null,
      error: `timed out after ${timeout} s`,
      stated: true
    };
  if (ABORTED.test(text))
    return { outcome: "cancelled", exit_code: null, error: "Cancelled", stated: true };

  return { outcome: "failed", exit_code: null, error: firstLine(text), stated: true };
}

export class Jobs {
  private records: Map<string, JobRecord>;
  private live = new Map<string, LiveJob>();
  private processes = new Set<ChildProcess>();
  private killOnExit = () => {
    for (const child of this.processes) {
      try {
        killGroupSync(child);
      } catch {}
    }
  };
  private streams = new Set<Promise<void>>();
  private listeners = new Set<() => void>();
  private closed = false;
  readonly results = new ResultSource(
    () => !this.closed && [...this.live.values()].some((job) => job.hold)
  );
  readonly bindingId: string;

  get activeBinding(): boolean {
    return !this.closed;
  }

  constructor(
    entries: readonly SessionEntry[],
    private options: ShellOptions & {
      sessionId: string;
      cwd: string;
      branch(): readonly SessionEntry[];
      append(type: string, data: unknown): void;
      warn?(message: string): void;
      started?(): void;
      foreignBash(): boolean;
    }
  ) {
    this.bindingId = options.sessionId;
    this.records = jobHistory(entries);
  }

  list(): JobRecord[] {
    return [...this.records.values()];
  }

  find(jobId: string): JobRecord | undefined {
    return this.closed ? undefined : this.records.get(jobId);
  }

  owned(jobId: string): JobRecord {
    if (this.closed) throw new Error("Job session ended");
    const record = this.find(jobId);
    if (!record) throw new Error("Unknown job");

    return record;
  }

  details<T extends JobRecord>(record: T): T & { binding_id: string } {
    return { ...record, binding_id: this.bindingId };
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    if (this.closed) return;

    for (const listener of this.listeners) listener();
  }

  async start(input: JobInput, ctx: ExtensionToolContext): Promise<JobDetails> {
    if (this.closed) throw new Error("Job session ended");
    const job_id = randomUUID();
    const log_file = join(tmpdir(), `${JOB_LOG_PREFIX}${job_id}.log`);
    const log = new JobLog(log_file);
    const controller = new AbortController();
    const live: Omit<LiveJob, "done"> = {
      controller,
      log,
      drop: false,
      hold: input.hold_run === true,
      output: Buffer.alloc(0),
      clipped: false
    };
    log.on("error", (error) => {
      live.writeError ??= error;
      controller.abort();
    });
    const closed = new Promise<void>((resolve) => log.once("close", resolve));
    this.streams.add(closed);
    void closed.then(() => this.streams.delete(closed));

    try {
      await once(log, "open");
    } catch (error) {
      throw new Error(`Job log file could not be opened: ${errorMessage(error)}`);
    }

    if (!this.activeBinding) {
      log.end();
      throw new Error("Job session ended");
    }

    if (this.options.foreignBash()) {
      log.end();
      throw new Error("Job not started: another extension owns bash");
    }

    const entry: JobEntry = {
      job_id,
      description: boundedText(input.description),
      command: boundedText(input.command),
      log_file,
      started_at: Date.now()
    };
    const record: JobRecord = { ...entry, state: "active", exit_code: null, ended_at: null };

    try {
      this.options.append(JOB_ENTRY, entry);
    } catch (error) {
      this.records.set(job_id, stoppedJob(entry));
      log.end();
      this.emit();
      throw new Error(`Job entry could not be saved: ${errorMessage(error)}`);
    }

    this.records.set(job_id, record);
    this.options.started?.();
    this.live.set(job_id, Object.assign(live, { done: this.run(record, live, input, ctx) }));
    this.emit();

    return this.details(record);
  }

  private trackProcess(child: ChildProcess): () => void {
    if (!this.processes.size) process.on("exit", this.killOnExit);
    this.processes.add(child);

    return () => {
      this.processes.delete(child);
      if (!this.processes.size) process.off("exit", this.killOnExit);
    };
  }

  private operations(live: Omit<LiveJob, "done">): BashOperations {
    return jobOperations({
      shellPath: this.options.shellPath,
      onData: (data) => {
        if (live.writeError || live.log.destroyed) return;

        if (live.log.writableLength + data.length > MAX_PENDING_LOG_BYTES) {
          live.writeError = new Error("Pending log output exceeded 16 MiB");
          live.controller.abort();
          live.log.destroy(live.writeError);

          return;
        }

        live.log.write(data);
        const output = Buffer.concat([live.output, data]);
        live.clipped ||= output.length > DEFAULT_MAX_BYTES;
        live.output = output.subarray(-DEFAULT_MAX_BYTES);
      },
      onStopError: (error) => (live.stopError ??= error),
      onSpawn: (child) => this.trackProcess(child)
    });
  }

  private async run(
    record: JobRecord,
    live: Omit<LiveJob, "done">,
    input: JobInput,
    ctx: ExtensionToolContext
  ): Promise<JobRecord> {
    const { commandPrefix } = this.options;
    const tool = createBashToolDefinition(this.options.cwd, {
      operations: this.operations(live),
      ...(commandPrefix ? { commandPrefix } : {})
    });
    let ended: Ended;
    let text: string;

    try {
      const result = await tool.execute(
        record.job_id,
        {
          command: input.command,
          ...(input.timeout === undefined ? {} : { timeout: input.timeout })
        },
        live.controller.signal,
        undefined,
        ctx
      );
      const code = exitSchema.parse(result.structuredContent).exit_code;
      ended = exited(live, code);
      text = code === 0 ? "" : `Command exited with code ${code}`;
    } catch (error) {
      text = errorMessage(error);
      ended = thrown(live, text);
    }

    if (!live.log.destroyed) live.log.end();
    await new Promise<void>((resolve) =>
      live.log.closed ? resolve() : live.log.once("close", () => resolve())
    );
    ended = writeFailure(live, ended.exit_code) ?? ended;
    if (live.stopError)
      ended = {
        outcome: "failed",
        exit_code: ended.exit_code,
        error: [ended.error, `Job cleanup failed: ${live.stopError.message}`]
          .filter(Boolean)
          .join("; ")
      };
    const output = formatLogTail(live.output, live.clipped);
    text = [output || (text ? "" : "(no output)"), text].filter(Boolean).join("\n\n");
    this.live.delete(record.job_id);
    const ended_at = Date.now();
    const done: JobRecord & { state: "inactive" } = {
      job_id: record.job_id,
      description: record.description,
      command: record.command,
      log_file: record.log_file,
      started_at: record.started_at,
      state: "inactive",
      outcome: ended.outcome,
      exit_code: ended.exit_code,
      ended_at,
      ...(ended.error ? { error: ended.error } : {})
    };
    if (this.closed || !hasJobStart(this.options.branch(), record.job_id)) return done;
    this.records.set(record.job_id, done);
    const end: JobEndEntry = {
      job_id: done.job_id,
      outcome: done.outcome,
      exit_code: done.exit_code,
      ...(done.error ? { error: done.error } : {}),
      ended_at
    };

    try {
      this.options.append(JOB_END_ENTRY, end);
    } catch (error) {
      this.options.warn?.(
        `pi-subagents: the end of job ${done.job_id} could not be saved: ${errorMessage(error)}`
      );
    }

    if (!live.drop || done.outcome !== "cancelled")
      this.results.publish({
        kind: "result",
        message: jobResultMessage(this.details(done), text, ended.stated === true),
        survivesChange: true
      });
    this.emit();

    return done;
  }

  async abort(jobId: string, { drop = false }: { drop?: boolean } = {}): Promise<JobRecord> {
    const record = this.owned(jobId);
    const live = this.live.get(jobId);
    if (record.state !== "active" || !live) throw new Error("Job is inactive");
    if (drop) live.drop = true;
    live.controller.abort();

    const done = await live.done;
    if (live.stopError) throw new Error(`Job cleanup failed: ${live.stopError.message}`);

    return done;
  }

  invalidate(): void {
    this.closed = true;
  }

  async shutdown(): Promise<void> {
    this.invalidate();
    const jobs = [...this.live];
    for (const [, job] of jobs) job.controller.abort();
    await Promise.all([...jobs.map(([, job]) => job.done), ...this.streams]);
    this.listeners.clear();
    const failures = jobs.flatMap(([id, job]) =>
      job.stopError ? [{ id, error: job.stopError }] : []
    );
    if (!failures.length) return;

    if (processDepth > 0)
      await forwardStopFailures(failures.map(({ id, error }) => `job ${id}: ${error.message}`));
    throw new AggregateError(
      failures.map(({ error }) => error),
      `Job cleanup failed: ${failures.map(({ error }) => error.message).join("; ")}`
    );
  }
}
