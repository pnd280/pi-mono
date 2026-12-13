import type {
  AgentBeforeSettleEventResult,
  AgentEndEvent,
  ExtensionAPI,
  ExtensionContext,
  TurnEndEvent,
  TurnEndEventResult
} from "@earendil-works/pi-coding-agent";
import type { WorkingMessageHandle } from "@pi-mono/libs/working-message";

import type { ResultDelivery } from "./config.ts";
import { Listeners } from "./listeners.ts";

export type ResultMessage = Parameters<ExtensionAPI["sendMessage"]>[0];

type ResultEvent =
  | { kind: "result"; message: ResultMessage; survivesChange: boolean }
  | { kind: "changed" };

export class ResultSource {
  private listeners = new Listeners<ResultEvent>();

  constructor(readonly holdsRun: () => boolean) {}

  subscribe(listener: (event: ResultEvent) => void): () => void {
    return this.listeners.subscribe(listener);
  }

  emit(event: ResultEvent): void {
    this.listeners.emit(event);
  }
}

type Pending = Extract<ResultEvent, { kind: "result" }>;

const WAITING_MESSAGE = "Waiting for background results";

const INPUT_POLL_MS = 250;

function isNormalReply(message: TurnEndEvent["message"] | undefined): boolean {
  return (
    message?.role === "assistant" &&
    (message.stopReason === "stop" || message.stopReason === "toolUse")
  );
}

function wakeIdle(
  pi: Pick<ExtensionAPI, "sendMessage">,
  [first, ...rest]: readonly ResultMessage[]
): void {
  if (!first) return;
  for (const message of rest) pi.sendMessage(message, { deliverAs: "nextTurn" });
  pi.sendMessage(first, { triggerTurn: true });
}

export class Delivery {
  private pending: Pending[] = [];
  private waiting = false;
  private wake: (() => void) | undefined;
  private closed = false;
  private suspended = false;
  private recheck: ReturnType<typeof setInterval> | undefined;
  private sources = new Map<ResultSource, () => void>();

  constructor(
    private pi: Pick<ExtensionAPI, "sendMessage">,
    private ctx: Pick<ExtensionContext, "isIdle" | "hasPendingMessages">,
    private deliversAfterSettle: boolean,
    private message: WorkingMessageHandle,
    private resultDelivery: ResultDelivery
  ) {}

  add(source: ResultSource): () => void {
    this.sources.set(
      source,
      source.subscribe((event) => this.receive(event))
    );

    return () => {
      this.sources.get(source)?.();
      this.sources.delete(source);
    };
  }

  private receive(event: ResultEvent): void {
    if (event.kind === "result") this.pending.push(event);
    this.wake?.();
    this.handoff();
  }

  private handoff(): void {
    if (!this.ready()) return this.stopRecheck();
    if (this.waiting) return;

    if (this.ctx.isIdle()) {
      this.stopRecheck();
      wakeIdle(this.pi, this.take());

      return;
    }

    this.recheck ??= setInterval(() => this.handoff(), INPUT_POLL_MS);
    this.recheck.unref();
  }

  private stopRecheck(): void {
    clearInterval(this.recheck);
    this.recheck = undefined;
  }

  private ready(): boolean {
    return !this.closed && !this.suspended && this.pending.length > 0;
  }

  private take(): ResultMessage[] {
    const pending = this.pending;
    this.pending = [];

    return pending.map((result) => result.message);
  }

  private async next(signal?: AbortSignal): Promise<boolean> {
    for (;;) {
      if (this.closed || signal?.aborted) return false;
      if (this.pending.length) return true;
      if (!this.holdsRun() || this.ctx.hasPendingMessages()) return false;

      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", done);
          this.wake = undefined;
          resolve();
        };

        const timer = setTimeout(done, INPUT_POLL_MS);
        signal?.addEventListener("abort", done, { once: true });
        this.wake = done;
      });
    }
  }

  turn(event: TurnEndEvent): TurnEndEventResult | undefined {
    if (this.resultDelivery !== "turn_end" || !this.ready() || !isNormalReply(event.message))
      return;

    return this.deliver();
  }

  private deliver(): TurnEndEventResult {
    for (const message of this.take()) this.pi.sendMessage(message, { triggerTurn: false });

    return { continue: true };
  }

  async end(event: AgentEndEvent, ctx: Pick<ExtensionContext, "signal">): Promise<void> {
    if (this.closed) return;
    const last = [...event.messages].reverse().find((message) => message.role === "assistant");
    if (!isNormalReply(last)) return;
    this.waiting = true;
    if (this.holdsRun()) this.message.setText(WAITING_MESSAGE);

    try {
      await this.next(ctx.signal);
    } finally {
      this.waiting = false;
      this.message.setText();
    }
  }

  private holdsRun(): boolean {
    return !this.suspended && [...this.sources.keys()].some((source) => source.holdsRun());
  }

  async settle(): Promise<AgentBeforeSettleEventResult | undefined> {
    if (!this.pending.length && this.deliversAfterSettle) return;
    this.waiting = true;

    try {
      if (!(await this.next()) || !this.ready()) return;

      return this.deliver();
    } finally {
      this.waiting = false;
    }
  }

  settled(ctx: Pick<ExtensionContext, "isIdle">): void {
    if (!this.ready() || !ctx.isIdle()) return;
    wakeIdle(this.pi, this.take());
  }

  suspend(): void {
    this.suspended = true;
    this.pending = this.pending.filter((result) => result.survivesChange);
    this.stopRecheck();
    this.wake?.();
  }

  resume(): void {
    this.suspended = false;
  }

  shutdown(): void {
    this.closed = true;
    for (const stop of this.sources.values()) stop();
    this.sources.clear();
    this.pending = [];
    this.stopRecheck();
    this.wake?.();
  }
}
