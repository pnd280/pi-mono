import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createBashToolDefinition,
  DEFAULT_MAX_BYTES,
  type BashOperations,
  type ExtensionToolContext,
  type SessionEntry,
  SettingsManager
} from "@earendil-works/pi-coding-agent";
import { errorMessage } from "@pi-mono/utils/errors";
import { z } from "zod";

import { processDepth } from "../child/depth.ts";
import { killGroupSync } from "../child/platform.ts";
import { forwardStopFailures } from "../child/stop-failures.ts";
import { JOB_END_ENTRY, JOB_ENTRY } from "../constants.ts";
import type { JobDetails, JobInput, JobRecord } from "../contract.ts";
import { ResultSource } from "../delivery.ts";
import { Listeners } from "../listeners.ts";
import { boundedText, firstLine, jobResultMessage } from "../result.ts";
import { formatLogTail, JobLog } from "./log.ts";
import { jobOperations, type JobEnd } from "./process.ts";
import { hasJobStart, jobHistory, stoppedJob, type JobEndEntry, type JobEntry } from "./records.ts";

const JOB_LOG_PREFIX = "pi-job-";

const MAX_PENDING_LOG_BYTES = 16 * 1024 * 1024;

type ShellOptions = { shellPath?: string; commandPrefix?: string };

type JobState = {
  controller: AbortController;
  log: JobLog;
  output: Buffer;
  clipped: boolean;
  stopError?: Error;
  drop: boolean;
  hold: boolean;
  writeError?: Error;
  end?: JobEnd;
  closed: Promise<void>;
};

type LiveJob = JobState & { done: Promise<JobRecord> };

type Ended = Pick<JobEndEntry, "outcome" | "exit_code" | "error"> & {
  stated?: true;
};

export function shellOptions(settings: {
  shellPath?: unknown;
  shellCommandPrefix?: unknown;
}): ShellOptions {
  const { shellPath, shellCommandPrefix } = settings;
  const path =
    typeof shellPath === "string" && shellPath
      ? SettingsManager.inMemory({ shellPath }).getShellPath()
      : undefined;

  return {
    ...(path ? { shellPath: path } : {}),
    ...(typeof shellCommandPrefix === "string" && shellCommandPrefix
      ? { commandPrefix: shellCommandPrefix }
      : {})
  };
}

const exitSchema = z.object({ exit_code: z.number() });

function exited(code: number, signal: NodeJS.Signals | null | undefined): Ended {
  if (code === 0) return { outcome: "completed", exit_code: 0 };

  return signal
    ? { outcome: "failed", exit_code: code, error: `terminated by ${signal}` }
    : { outcome: "failed", exit_code: code };
}

function thrown(end: JobEnd | undefined, input: JobInput, text: string): Ended {
  if (end?.cause === "aborted")
    return { outcome: "cancelled", exit_code: null, error: "Cancelled", stated: true };
  const error = end?.cause === "timeout" ? `timed out after ${input.timeout} s` : firstLine(text);

  return { outcome: "failed", exit_code: null, error, stated: true };
}

export class Jobs {
  private listeners = new Listeners();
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
  private closed = false;
  readonly results = new ResultSource(
    () => !this.closed && [...this.live.values()].some((job) => job.hold)
  );
  readonly bindingId: string;

  constructor(
    entries: readonly SessionEntry[],
    private options: ShellOptions & {
      sessionId: string;
      cwd: string;
      branch(): readonly SessionEntry[];
      append(type: string, data: unknown): void;
      warn(message: string): void;
      started(): void;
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
    return this.listeners.subscribe(listener);
  }

  private changed(): void {
    if (!this.closed) this.listeners.emit();
  }

  async start(input: JobInput, ctx: ExtensionToolContext): Promise<JobDetails> {
    const job_id = randomUUID();
    const log_file = join(tmpdir(), `${JOB_LOG_PREFIX}${job_id}.log`);
    const log = new JobLog(log_file);
    const controller = new AbortController();
    const closed = new Promise<void>((resolve) => log.once("close", resolve));
    const live: JobState = {
      controller,
      log,
      drop: false,
      hold: input.hold_run === true,
      output: Buffer.alloc(0),
      clipped: false,
      closed
    };
    log.on("error", (error) => {
      live.writeError ??= error;
      controller.abort();
    });
    this.streams.add(closed);
    void closed.then(() => this.streams.delete(closed));

    try {
      await once(log, "open");
    } catch (error) {
      throw new Error(`Job log file could not be opened: ${errorMessage(error)}`);
    }

    const discard = async (message: string): Promise<never> => {
      log.end();
      await closed;
      await rm(log_file, { force: true }).catch(() => undefined);
      throw new Error(message);
    };

    if (this.closed) return discard("Job session ended");
    if (this.options.foreignBash()) return discard("Job not started: another extension owns bash");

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
      if (!hasJobStart(this.options.branch(), job_id))
        return discard(`Job entry could not be saved: ${errorMessage(error)}`);
      log.end();
      this.records.set(job_id, stoppedJob(entry));
      this.changed();
      throw new Error(`Job not started: ${errorMessage(error)}`);
    }

    this.records.set(job_id, record);
    this.options.started();
    this.live.set(job_id, Object.assign(live, { done: this.run(entry, live, input, ctx) }));
    this.changed();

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

  private operations(live: JobState): BashOperations {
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
      onSpawn: (child) => this.trackProcess(child),
      onEnd: (end) => (live.end = end)
    });
  }

  private async run(
    entry: JobEntry,
    live: JobState,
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
        entry.job_id,
        {
          command: input.command,
          ...(input.timeout === undefined ? {} : { timeout: input.timeout })
        },
        live.controller.signal,
        undefined,
        ctx
      );
      const code = exitSchema.parse(result.structuredContent).exit_code;
      ended = exited(code, live.end?.signal);
      text = code === 0 ? "" : `Command exited with code ${code}`;
    } catch (error) {
      text = errorMessage(error);
      ended = thrown(live.end, input, text);
    }

    if (!live.log.destroyed) live.log.end();
    await live.closed;
    if (live.writeError)
      ended = {
        outcome: "failed",
        exit_code: ended.exit_code,
        error: `Log file write failed: ${live.writeError.message}`
      };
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
    this.live.delete(entry.job_id);
    const end: JobEndEntry = {
      job_id: entry.job_id,
      outcome: ended.outcome,
      exit_code: ended.exit_code,
      ...(ended.error ? { error: ended.error } : {}),
      ended_at: Date.now()
    };
    const done: JobRecord & { state: "inactive" } = { ...entry, ...end, state: "inactive" };
    if (this.closed || !hasJobStart(this.options.branch(), entry.job_id)) return done;
    this.records.set(entry.job_id, done);

    try {
      this.options.append(JOB_END_ENTRY, end);
    } catch (error) {
      this.options.warn(
        `pi-subagents: the end of job ${done.job_id} could not be saved: ${errorMessage(error)}`
      );
    }

    if (!live.drop || done.outcome !== "cancelled")
      this.results.emit({
        kind: "result",
        message: jobResultMessage(this.details(done), text, ended.stated === true),
        survivesChange: true
      });
    this.changed();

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
