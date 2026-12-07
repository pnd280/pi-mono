import { randomUUID } from "node:crypto";

import type { ChildMessage, ControlRequest } from "../coordination/protocol.ts";
import type { ToolDetails } from "../details.ts";
import { detailsUsage } from "../result.ts";
import type { TaskRecord } from "./records.ts";
import type { Run } from "./run.ts";

type Delivery = ToolDetails["delivery"];

export type RouteHost = {
  bindingId: string;
  lifetime: AbortSignal;
  live: ReadonlyMap<string, Run>;
  owned(taskId: string): TaskRecord;
  belongsTo(parent: string, taskId: string): boolean;
};

export type Cancelled = {
  record: TaskRecord & { state: "inactive"; outcome: "cancelled" };
  details: ToolDetails;
};

type Answer = Omit<Extract<ChildMessage, { kind: "control-reply" }>, "kind" | "request_id">;

type Target = {
  run: Run;
  input(prompt: string, delivery: Delivery): Promise<Answer | undefined>;
  cancel(reason: string, drop: boolean): Promise<Answer | undefined>;
  promote(): Promise<Answer | undefined>;
};

function local(host: RouteHost, run: Run): Target {
  return {
    run,
    async input(prompt, delivery) {
      return (await run.input(prompt, delivery))
        ? { details: { ...run.details, delivery } }
        : undefined;
    },
    async cancel(reason, drop) {
      const end = await run.cancel(reason, { drop });
      if (end.outcome !== "cancelled") return undefined;

      return {
        record: host.owned(run.taskId),
        details: { ...run.details },
        ...(end.stopError
          ? { error: `Task cancelled, but owned-process cleanup failed: ${end.stopError}` }
          : {})
      };
    },
    async promote() {
      run.promote();

      return { record: host.owned(run.taskId) };
    }
  };
}

function routed(run: Run, taskId: string): Target {
  const request = (value: ControlRequest): Promise<Answer | undefined> => {
    const request_id = randomUUID();

    return run.child.ask("control", { ...value, request_id }, (message) =>
      message.kind === "control-reply" && message.request_id === request_id ? message : undefined
    );
  };

  return {
    run,
    input: (prompt, delivery) => request({ kind: "input", task_id: taskId, prompt, delivery }),
    cancel: (reason) => request({ kind: "abort", task_id: taskId, reason }),
    promote: () => request({ kind: "background", task_id: taskId })
  };
}

function recordDetails(bindingId: string, record: TaskRecord): Omit<ToolDetails, "state"> {
  return {
    task_id: record.task_id,
    binding_id: bindingId,
    description: record.description,
    model: record.model,
    thinking: record.thinking,
    ...(record.requested_launch_args.length ? { launch_args: record.requested_launch_args } : {}),
    background: record.background,
    delivery: "follow_up",
    started_at: record.started_at,
    ended_at: record.ended_at,
    activity: "",
    usage: record.usage ?? detailsUsage()
  };
}

export class Route {
  constructor(private readonly host: RouteHost) {}

  async input(
    taskId: string,
    prompt: string,
    delivery: Delivery
  ): Promise<ToolDetails | undefined> {
    const target = this.target(taskId);
    if (!target) return undefined;
    const answer = await this.answer(target.input(prompt, delivery));

    if (!answer) {
      await target.run.done;

      return undefined;
    }

    if (!answer.details) throw new Error("Subagent input acknowledgement is missing its result");
    const now = Date.now();

    return {
      ...answer.details,
      binding_id: this.host.bindingId,
      state: "running",
      started_at: now,
      ended_at: now,
      returned: "input",
      usage: detailsUsage()
    };
  }

  async cancel(taskId: string, reason: string, { drop }: { drop: boolean }): Promise<Cancelled> {
    const target = this.target(taskId);
    if (!target) throw new Error("Task is inactive");
    const answer = await this.answer(target.cancel(reason, drop));
    if (!answer) throw new Error("Task is inactive");
    const { record } = answer;
    if (record?.state !== "inactive" || record.outcome !== "cancelled")
      throw new Error("Invalid subagent abort acknowledgement");
    const details: ToolDetails = {
      ...(answer.details ?? recordDetails(this.host.bindingId, record)),
      state: record.outcome
    };
    details.ended_at ??= Date.now();

    return { record: { ...record, outcome: record.outcome }, details };
  }

  async promote(taskId: string): Promise<TaskRecord> {
    const target = this.target(taskId);
    if (!target) throw new Error("Task is inactive");
    if (this.host.owned(taskId).background) throw new Error("Task is already in the background");
    const answer = await this.answer(target.promote());
    if (!answer) throw new Error("Task is inactive");
    if (!answer.record) throw new Error("Invalid subagent background acknowledgement");

    return answer.record;
  }

  private target(taskId: string): Target | undefined {
    const { host } = this;
    if (host.owned(taskId).state !== "active") return undefined;
    const run = host.live.get(taskId);
    if (run) return local(host, run);
    for (const [id, owner] of host.live)
      if (host.belongsTo(id, taskId)) return routed(owner, taskId);
    throw new Error("Task is inactive");
  }

  private async answer(pending: Promise<Answer | undefined>): Promise<Answer | undefined> {
    const answer = await pending;
    this.host.lifetime.throwIfAborted();
    if (answer?.error) throw new Error(answer.error);

    return answer;
  }
}
