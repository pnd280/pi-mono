import type { JsonAgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { errorMessage } from "@pi-mono/utils/errors";

import type { TaskRecord } from "../tasks/records.ts";
import type { Tasks } from "../tasks/registry.ts";
import { readRunFile, type RunHistory } from "./sessions.ts";
import { Transcript } from "./transcript.ts";

const REFRESH_EVENTS: ReadonlySet<JsonAgentSessionEvent["type"]> = new Set([
  "entry_appended",
  "message_end",
  "agent_settled",
  "compaction_end"
]);

export type RunConnection = {
  readonly cwd: string;
  readonly done: Promise<unknown>;
  events(listener: (event: JsonAgentSessionEvent) => void): () => void;
};

class TaskSource {
  readonly transcript = new Transcript();
  cwd = "";
  unavailable: string | undefined;
  ready = false;
  private live: TaskRecord | undefined;
  private unsubscribeLive: (() => void) | undefined;
  private holders = 0;
  private active = true;
  private pending = false;
  private refreshing = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private listeners = new Set<() => void>();

  constructor(
    private record: TaskRecord,
    private onDispose: () => void
  ) {}

  retain(): this {
    this.holders++;

    return this;
  }

  release(): void {
    if (--this.holders <= 0) this.dispose();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }

  private isActive(): boolean {
    return this.active;
  }

  begin(record: TaskRecord, connection: RunConnection): void {
    if (!this.active) return;
    this.unsubscribeLive?.();
    this.record = record;
    this.live = record;
    this.cwd = connection.cwd;
    this.ready = true;
    this.unavailable = undefined;
    this.transcript.observe(record.run_id);
    this.unsubscribeLive = connection.events((event) => {
      try {
        this.event(event);
      } catch {
        this.unavailable = "Transcript update unavailable";
      }
    });
    void connection.done.then(() => this.finish(record));
    this.changed();
    this.refresh();
  }

  follow(record: TaskRecord): void {
    if (!this.active || record === this.record) return;
    this.record = record;
    if (this.live?.run_id !== record.run_id) this.refresh();
  }

  private event(event: JsonAgentSessionEvent): void {
    if (!this.active || ("parentToolCallId" in event && event.parentToolCallId)) return;
    this.transcript.event(event);
    if (REFRESH_EVENTS.has(event.type)) this.refresh();
  }

  refresh(): void {
    if (!this.active || this.listeners.size === 0) return;
    this.pending = true;
    if (this.refreshing || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.load();
    }, 30);
  }

  private async load(): Promise<void> {
    if (!this.active || this.refreshing) return;
    this.refreshing = true;
    this.pending = false;
    const record = this.record;

    try {
      const history = await readRunFile(record);
      if (!this.isActive()) return;

      if (history.runId !== this.record.run_id) {
        this.pending = true;

        return;
      }

      if (history.cwd) this.cwd = history.cwd;
      this.ready = true;
      this.transcript.replace(history, this.record.state === "active");
      this.unavailable = undefined;
      this.changed();
    } catch (error) {
      if (!this.isActive() || record.run_id !== this.record.run_id) return;
      this.unavailable = errorMessage(error);
      this.changed();
    } finally {
      this.refreshing = false;
      if (this.pending) this.refresh();
    }
  }

  private finish(live: TaskRecord): void {
    if (!this.active || live !== this.live) return;
    this.live = undefined;
    this.unsubscribeLive?.();
    this.unsubscribeLive = undefined;
    this.transcript.stop();
    this.refresh();
  }

  private dispose(): void {
    if (!this.active) return;
    this.active = false;
    clearTimeout(this.timer);
    this.unsubscribeLive?.();
    this.listeners.clear();
    this.transcript.dispose();
    this.onDispose();
  }
}

export class TaskView {
  private source: TaskSource | undefined;
  private listeners = new Set<() => void>();
  private unsubscribe: () => void;

  constructor(source: TaskSource) {
    this.source = source.retain();
    this.unsubscribe = source.subscribe(() => this.changed());
    source.refresh();
  }

  get transcript(): Transcript | undefined {
    return this.source?.ready ? this.source.transcript : undefined;
  }

  get unavailable(): string | undefined {
    return this.source?.unavailable;
  }

  get cwd(): string {
    return this.source?.cwd ?? "";
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }

  dispose(): void {
    this.unsubscribe();
    this.source?.release();
    this.source = undefined;
    this.listeners.clear();
  }
}

export class RunReader {
  private sources = new Map<string, TaskSource>();
  private live = new Map<TaskSource, RunConnection>();
  private unsubscribe: () => void;

  constructor(private tasks: Pick<Tasks, "subscribe" | "owned">) {
    this.unsubscribe = tasks.subscribe((event) => {
      if (event.kind === "run") this.begin(event.record, event.run);

      for (const [taskId, source] of this.sources) {
        const record = this.record(taskId);
        if (record) source.follow(record);
      }
    });
  }

  private record(taskId: string): TaskRecord | undefined {
    try {
      return this.tasks.owned(taskId);
    } catch {
      return undefined;
    }
  }

  private source(record: TaskRecord): TaskSource {
    const id = record.task_id;
    const existing = this.sources.get(id);
    if (existing) return existing;

    const source: TaskSource = new TaskSource(record, () => {
      if (this.sources.get(id) === source) this.sources.delete(id);
    });
    this.sources.set(id, source);

    return source;
  }

  private begin(record: TaskRecord, run: RunConnection): void {
    const source = this.source(record);
    if (!this.live.has(source)) source.retain();
    this.live.set(source, run);
    source.begin(record, run);
    void run.done.then(() => {
      if (this.live.get(source) !== run) return;
      this.live.delete(source);
      source.release();
    });
  }

  async read(taskId: string): Promise<{ record: TaskRecord; history: RunHistory }> {
    const record = this.tasks.owned(taskId);

    return { record, history: await readRunFile(record) };
  }

  observe(taskId: string): TaskView {
    const record = this.tasks.owned(taskId);
    const source = this.source(record);
    source.follow(record);

    return new TaskView(source);
  }

  dispose(): void {
    this.unsubscribe();
    for (const source of this.live.keys()) source.release();
    this.live.clear();
  }
}
