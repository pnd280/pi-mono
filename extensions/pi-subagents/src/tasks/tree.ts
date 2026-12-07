import { isDeepStrictEqual } from "node:util";

import type { SessionEntry } from "@earendil-works/pi-coding-agent";

import { readRunFile } from "../history/sessions.ts";
import { stopRun, taskHistory, type TaskRecord } from "./records.ts";

const REFRESH_MS = 1_000;

export type Urgency = "immediate" | "debounced";

type Listing = { list: readonly TaskRecord[]; byId: ReadonlyMap<string, TaskRecord> };

async function fileDescendants(roots: readonly TaskRecord[]): Promise<TaskRecord[]> {
  const seen = new Set(roots.map((task) => task.task_id));
  const found: TaskRecord[] = [];
  const pending = [...roots];

  for (const task of pending) {
    let entries: readonly SessionEntry[];

    try {
      ({ entries } = await readRunFile(task, { descendants: true }));
    } catch {
      continue;
    }

    for (const child of taskHistory(entries, task.task_id).values()) {
      if (seen.has(child.task_id)) continue;
      seen.add(child.task_id);
      found.push(child);
      pending.push(child);
    }
  }

  return found;
}

export class TaskTree {
  private records: Map<string, TaskRecord>;
  private read = new Set<string>();
  private reads = { started: 0, applied: 0 };
  private order: Listing | undefined;
  private observers = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private closed = false;

  constructor(
    entries: readonly SessionEntry[],
    private readonly parent: string | null,
    private readonly onChange: (publish?: { record: TaskRecord; urgency: Urgency }) => void
  ) {
    this.records = taskHistory(entries, parent);
  }

  list(): readonly TaskRecord[] {
    return this.listed().list;
  }

  direct(): TaskRecord[] {
    return this.list().filter((record) => record.parent_task_id === this.parent);
  }

  active(taskId?: string): TaskRecord[] {
    return this.list().filter(
      (record) =>
        record.state === "active" &&
        (taskId === undefined ||
          (record.task_id !== taskId && this.belongsTo(taskId, record.task_id)))
    );
  }

  find(taskId: string): TaskRecord | undefined {
    return this.listed().byId.get(taskId);
  }

  owned(taskId: string): TaskRecord {
    const record = this.find(taskId);
    if (!record) throw new Error("Task does not belong to this session");

    return record;
  }

  belongsTo(parent: string, taskId: string): boolean {
    const seen = new Set<string>();
    let current: string | null = taskId;

    while (current !== null && !seen.has(current)) {
      if (current === parent) return true;
      seen.add(current);
      current = this.records.get(current)?.parent_task_id ?? null;
    }

    return false;
  }

  update(record: TaskRecord, urgency: Urgency): void {
    this.read.delete(record.task_id);
    if (this.records.get(record.task_id) !== record) this.order = undefined;
    this.records.set(record.task_id, record);
    this.onChange({ record, urgency });
  }

  end(record: TaskRecord): void {
    for (const descendant of this.active(record.task_id))
      this.update(stopRun(descendant), "immediate");

    this.update(record, "immediate");
  }

  accept(child: string, record: TaskRecord): boolean {
    const previous = this.records.get(record.task_id);
    if (
      record.parent_task_id === null ||
      !this.belongsTo(child, record.parent_task_id) ||
      record.task_id === this.parent ||
      this.belongsTo(record.task_id, child) ||
      (previous !== undefined && previous.parent_task_id !== record.parent_task_id)
    )
      return false;
    this.update(record, "immediate");

    return true;
  }

  async refresh(): Promise<void> {
    const sequence = ++this.reads.started;
    const descendants = await fileDescendants(
      this.list().filter((record) => !this.read.has(record.task_id))
    );
    if (this.closed || sequence < this.reads.applied) return;
    this.reads.applied = sequence;
    const found = new Set(descendants.map((record) => record.task_id));
    let removed = false;

    for (const taskId of this.read) {
      if (found.has(taskId)) continue;
      this.read.delete(taskId);
      this.records.delete(taskId);
      removed = true;
    }

    let updated = 0;

    for (const record of descendants) {
      const previous = this.records.get(record.task_id);
      if (previous && (!this.read.has(record.task_id) || isDeepStrictEqual(previous, record)))
        continue;
      this.records.set(record.task_id, record);
      this.read.add(record.task_id);
      updated++;
    }

    if (removed || updated) this.order = undefined;
    if (removed) this.onChange();
    for (let i = 0; i < updated; i++) this.onChange();
  }

  observe(): () => void {
    if (this.closed) return () => {};

    let observing = true;
    this.observers++;
    this.timer ??= setInterval(() => void this.refresh(), REFRESH_MS);
    void this.refresh();

    return () => {
      if (!observing) return;
      observing = false;
      if (--this.observers > 0) return;
      clearInterval(this.timer);
      this.timer = undefined;
    };
  }

  close(): void {
    this.closed = true;
    clearInterval(this.timer);
    this.timer = undefined;
  }

  private listed(): Listing {
    if (this.order) return this.order;
    const children = new Map<string | null, TaskRecord[]>();

    for (const record of this.records.values()) {
      const siblings = children.get(record.parent_task_id);
      if (siblings) siblings.push(record);
      else children.set(record.parent_task_id, [record]);
    }

    const list: TaskRecord[] = [];
    const byId = new Map<string, TaskRecord>();

    const visit = (parent: string | null) => {
      for (const record of children.get(parent) ?? []) {
        if (byId.has(record.task_id)) continue;
        byId.set(record.task_id, record);
        list.push(record);
        visit(record.task_id);
      }
    };

    visit(this.parent);
    this.order = { list, byId };

    return this.order;
  }
}
