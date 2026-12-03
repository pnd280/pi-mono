import type { ExtensionContext, SessionEntry } from "@earendil-works/pi-coding-agent";
import { displayText } from "@pi-mono/libs/tui/terminal-text";
import { errorMessage } from "@pi-mono/utils/errors";

import type { SubagentsConfig } from "./config.ts";
import type { Delivery } from "./delivery.ts";
import { RunReader } from "./history/reader.ts";
import { Jobs } from "./jobs/registry.ts";
import { Panels } from "./task-panel/panels.ts";
import { Tasks } from "./tasks/registry.ts";
import { taskWidget } from "./widget.ts";

type TasksOptions = ConstructorParameters<typeof Tasks>[2];

type JobsOptions = ConstructorParameters<typeof Jobs>[1];

export type BindingSession = {
  config: SubagentsConfig;
  branch(): readonly SessionEntry[];
  tasks: Omit<TasksOptions, "append" | "warn">;
  jobs: Omit<JobsOptions, "branch" | "append" | "warn">;
  append(type: string, data: unknown): void;
  warn(message: string): void;
  delivery: Delivery;
  ui: Pick<ExtensionContext, "mode" | "ui">;
};

type Bound = {
  readonly tasks: Tasks;
  readonly jobs: Jobs;
  readonly reader: RunReader;
  readonly panels: Panels;
};

type Opened = {
  readonly session: BindingSession;
  readonly jobs: Jobs;
  bound: Bound | undefined;
  release: () => void;
  stopped: Promise<void>;
  widget: { dispose(): void };
};

export function navigationLeaf(target: SessionEntry | undefined, targetId: string): string | null {
  return (target?.type === "message" && target.message.role === "user") ||
    target?.type === "custom_message"
    ? target.parentId
    : targetId;
}

export class SessionBinding {
  private opened: Opened | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private revoked = false;

  get delivery(): Delivery | undefined {
    return this.opened?.session.delivery;
  }

  isCurrent(part: Tasks | Jobs | Bound | undefined): boolean {
    const opened = this.opened;
    if (this.revoked || !opened || !part) return false;

    return part === opened.jobs || part === opened.bound || part === opened.bound?.tasks;
  }

  private run<T>(transition: () => Promise<T>): Promise<T> {
    const result = this.queue.then(transition);
    this.queue = result.catch(() => {});

    return result;
  }

  open(session: BindingSession): Promise<void> {
    return this.run(async () => {
      if (this.revoked) return;
      await this.stop(true);
      const jobs: Jobs = new Jobs(session.branch(), {
        ...session.jobs,
        branch: () => session.branch(),
        append: (type, data) => {
          if (this.isCurrent(jobs)) session.append(type, data);
        },
        warn: (message) => {
          if (this.isCurrent(jobs)) session.warn(message);
        }
      });
      const opened: Opened = {
        session,
        jobs,
        bound: undefined,
        release: () => {},
        stopped: Promise.resolve(),
        widget: { dispose() {} }
      };
      session.delivery.add(jobs.results);
      this.opened = opened;
      await this.openTasks(opened);
    });
  }

  beforeChange(): Promise<void> {
    return this.run(async () => {
      const opened = this.opened;
      if (!opened?.bound) return;
      const stopped = this.stopTasks(opened, true);
      opened.session.delivery.suspend();
      this.showWidget(opened, undefined);
      await stopped;
    });
  }

  current(): Promise<Bound | undefined> {
    return this.run(() => this.reopen());
  }

  openFromClick(open: (bound: Bound) => Promise<void> | undefined): void {
    void this.current()
      .then((bound) => bound && open(bound))
      .catch((error: unknown) =>
        this.opened?.session.ui.ui.notify(displayText(errorMessage(error)), "error")
      );
  }

  runStarted(): Promise<void> {
    return this.run(async () => {
      await this.reopen();
      this.opened?.session.delivery.resume();
    });
  }

  private async reopen(): Promise<Bound | undefined> {
    const opened = this.opened;
    if (!opened || opened.bound) return this.revoked ? undefined : opened?.bound;
    await opened.stopped;
    if (this.revoked) return;

    return this.openTasks(opened);
  }

  revoke(): void {
    this.revoked = true;
    const opened = this.opened;
    if (!opened) return;
    opened.jobs.invalidate();
    opened.bound?.tasks.invalidate();
    opened.session.delivery.shutdown();
  }

  close(immediate: boolean): Promise<void> {
    return this.run(() => this.stop(immediate));
  }

  private async stop(immediate: boolean): Promise<void> {
    const opened = this.opened;
    if (!opened) return;
    this.opened = undefined;
    opened.jobs.invalidate();
    const tasksStopped = this.stopTasks(opened, immediate);
    const jobsStopped = opened.jobs.shutdown();
    opened.session.delivery.shutdown();
    opened.widget.dispose();
    const stopped = await Promise.allSettled([tasksStopped, jobsStopped]);
    const failures = stopped.flatMap((result): unknown[] =>
      result.status === "rejected" ? [result.reason] : []
    );
    if (failures.length) throw new AggregateError(failures, failures.map(errorMessage).join("; "));
  }

  private async openTasks(opened: Opened): Promise<Bound | undefined> {
    const { session, jobs } = opened;
    const tasks: Tasks = new Tasks(session.config, session.branch(), {
      ...session.tasks,
      append: (type, data) => {
        if (this.isCurrent(tasks)) session.append(type, data);
      },
      warn: (message) => {
        if (this.isCurrent(tasks)) session.warn(`pi-subagents: ${message}`);
      }
    });
    const reader = new RunReader(tasks);
    await tasks.tree.refresh();
    if (this.revoked) tasks.invalidate();
    const bound: Bound = {
      tasks,
      jobs,
      reader,
      panels: new Panels(tasks, jobs, reader, session.ui)
    };
    opened.bound = bound;
    opened.release = session.delivery.add(tasks.results);
    this.showWidget(opened, tasks);

    return this.revoked ? undefined : bound;
  }

  private stopTasks(opened: Opened, immediate: boolean): Promise<void> {
    const { bound } = opened;
    if (!bound) return opened.stopped;
    opened.bound = undefined;
    const stopped = bound.tasks.shutdown(immediate);
    opened.stopped = stopped.catch(() => {});
    opened.release();
    bound.reader.dispose();
    bound.panels.dispose();

    return stopped;
  }

  private showWidget(opened: Opened, tasks: Tasks | undefined): void {
    opened.widget.dispose();
    opened.widget = taskWidget(tasks, opened.jobs, opened.session.ui, () =>
      this.openFromClick((bound) => bound.panels.open())
    );
  }
}
