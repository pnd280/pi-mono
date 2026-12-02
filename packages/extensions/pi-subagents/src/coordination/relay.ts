import { randomUUID } from "node:crypto";

import { Capacity, type Slot } from "../tasks/capacity.ts";
import type { TaskRecord } from "../tasks/records.ts";
import type { TaskTree, Urgency } from "../tasks/tree.ts";
import type { ChildMessage, SlotReply } from "./protocol.ts";

const UPDATE_DEBOUNCE_MS = 100;

type RelayHost = {
  self: string | undefined;
  send(message: ChildMessage): void;
  reply(childId: string, message: SlotReply): Promise<void>;
};

export class Relay {
  private active = true;
  private capacity: Capacity;
  private routes = new Map<string, { child: string; owner: string }>();
  private grants = new Map<string, { child: string; owner: string; release(): void }>();
  private pending = new Map<
    string,
    { resolve(value: Slot): void; reject(error: Error): void; dispose(): void }
  >();
  private updates = new Map<string, { record: TaskRecord; timer: ReturnType<typeof setTimeout> }>();

  constructor(
    private host: RelayHost,
    private tree: Pick<TaskTree, "accept" | "belongsTo">,
    private limits: { maxConcurrent: number; maxQueued: number }
  ) {
    this.capacity = new Capacity(limits.maxConcurrent, limits.maxQueued);
  }

  acquire(signal?: AbortSignal): Promise<Slot> {
    if (!this.active || signal?.aborted)
      return Promise.reject(new Error("Subagent launch cancelled"));
    const owner = this.host.self;
    if (owner === undefined) return this.capacity.acquire(signal);
    const requestId = randomUUID();

    return new Promise((resolve, reject) => {
      const abort = () => {
        this.pending.delete(requestId);
        signal?.removeEventListener("abort", abort);
        this.release(requestId, owner);
        reject(new Error("Cancelled by turn abort"));
      };

      this.pending.set(requestId, {
        resolve,
        reject,
        dispose: () => signal?.removeEventListener("abort", abort)
      });
      signal?.addEventListener("abort", abort, { once: true });

      try {
        this.host.send({ kind: "slot-request", request_id: requestId, owner });
      } catch (error) {
        this.pending.get(requestId)?.dispose();
        this.pending.delete(requestId);
        reject(error);
      }
    });
  }

  private release(requestId: string, owner: string): void {
    try {
      this.host.send({ kind: "slot-release", request_id: requestId, owner });
    } catch {}
  }

  publish(record: TaskRecord, urgency: Urgency): void {
    if (this.host.self === undefined || !this.active) return;
    const taskId = record.task_id;
    const pending = this.updates.get(taskId);

    if (urgency === "debounced") {
      if (pending) {
        pending.record = record;

        return;
      }

      const update = {
        record,
        timer: setTimeout(() => {
          this.updates.delete(taskId);
          this.sendRecord(update.record);
        }, UPDATE_DEBOUNCE_MS)
      };
      this.updates.set(taskId, update);

      return;
    }

    clearTimeout(pending?.timer);
    this.updates.delete(taskId);
    this.sendRecord(record);
  }

  private sendRecord(record: TaskRecord): void {
    if (!this.active) return;

    try {
      this.host.send({ kind: "task", record });
    } catch {}
  }

  receive(child: string, message: ChildMessage): void {
    if (!this.active) return;

    if (message.kind === "task") {
      if (!this.tree.accept(child, message.record)) return;
      if (message.record.state === "inactive") this.exited(message.record.task_id);
    } else if (message.kind === "slot-request") {
      if (!this.tree.belongsTo(child, message.owner)) return;
      this.routes.set(message.request_id, { child, owner: message.owner });
      if (this.host.self === undefined) this.grant(child, message.request_id, message.owner);
      else this.host.send(message);
    } else if (message.kind === "slot-release") {
      const route = this.routes.get(message.request_id);
      if (route?.child !== child || route.owner !== message.owner) return;
      this.routes.delete(message.request_id);
      this.free(message.request_id, message.owner);
    }
  }

  private free(requestId: string, owner: string): void {
    if (this.host.self !== undefined) {
      this.release(requestId, owner);

      return;
    }

    this.grants.get(requestId)?.release();
    this.grants.delete(requestId);
  }

  private grant(child: string, requestId: string, owner: string): void {
    const release = this.capacity.tryAcquire();
    if (release) this.grants.set(requestId, { child, owner, release });
    else this.routes.delete(requestId);
    const reply: SlotReply = {
      request_id: requestId,
      owner,
      granted: !!release,
      ...(!release
        ? {
            error: `capacity reached (${this.limits.maxConcurrent} subagents running); do the work yourself`
          }
        : {})
    };
    void this.host.reply(child, reply).catch(() => {
      this.routes.delete(requestId);
      this.free(requestId, owner);
    });
  }

  async reply(message: SlotReply): Promise<void> {
    if (!this.active) throw new Error("Subagent session ended");

    if (message.owner !== this.host.self) {
      const route = this.routes.get(message.request_id);
      if (!route || route.owner !== message.owner) throw new Error("Unknown subagent slot request");
      if (!message.granted) this.routes.delete(message.request_id);

      try {
        await this.host.reply(route.child, message);
      } catch (error) {
        this.routes.delete(message.request_id);
        if (message.granted) this.release(message.request_id, message.owner);
        throw error;
      }

      return;
    }

    const pending = this.pending.get(message.request_id);

    if (!pending) {
      if (message.granted) this.release(message.request_id, message.owner);

      return;
    }

    pending.dispose();
    this.pending.delete(message.request_id);

    if (!message.granted) pending.reject(new Error(message.error ?? "Subagent capacity reached"));
    else {
      let released = false;
      pending.resolve(() => {
        if (released) return;
        released = true;
        this.release(message.request_id, message.owner);
      });
    }
  }

  exited(taskId: string): void {
    for (const [id, route] of this.routes) {
      if (route.child !== taskId && !this.tree.belongsTo(taskId, route.owner)) continue;
      this.routes.delete(id);
      this.free(id, route.owner);
    }

    for (const [id, grant] of this.grants)
      if (grant.child === taskId || this.tree.belongsTo(taskId, grant.owner))
        this.free(id, grant.owner);
  }

  invalidate(): void {
    this.active = false;
    this.capacity.shutdown();
    for (const { timer } of this.updates.values()) clearTimeout(timer);
    this.updates.clear();

    for (const pending of this.pending.values()) {
      pending.dispose();
      pending.reject(new Error("Subagent session ended"));
    }

    this.pending.clear();
  }

  shutdown(): void {
    this.invalidate();
    for (const grant of this.grants.values()) grant.release();
    this.grants.clear();
    this.routes.clear();
  }
}
