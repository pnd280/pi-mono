import type { EventBus, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { errorMessage } from "@pi-mono/utils/errors";
import { z } from "zod";

import { displayText } from "../tui/terminal-text/index.ts";

export type Notify = (message: string, type: "warning" | "error") => void;

type NotifyContext = Pick<ExtensionContext, "hasUI"> & {
  ui: Pick<ExtensionContext["ui"], "notify">;
};

type Protocol = { readonly name: string; readonly version: number };

export const participantIdSchema = z
  .string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/)
  .max(200);

export function rendezvous<Shared>(
  events: EventBus,
  protocol: Protocol,
  install: () => Shared
): Shared {
  const channel = `pi-mono:coordinator:${protocol.name}@${protocol.version}`;
  let found: Shared | undefined;
  events.emit(channel, (answer: Shared) => {
    found ??= answer;
  });
  const shared = found ?? install();
  events.on(channel, (request: unknown) => {
    if (typeof request === "function") Reflect.apply(request, undefined, [shared]);
  });

  return shared;
}

export class Emissions {
  private readonly seen = new WeakSet<object>();

  first(ctx: object): boolean {
    if (this.seen.has(ctx)) return false;
    this.seen.add(ctx);

    return true;
  }
}

export type Participant = {
  readonly id: string;
  active(): boolean;
};

export class Roster {
  private readonly live: Participant[] = [];

  constructor(private readonly name: string) {}

  join(id: string): Participant {
    const parsed = participantIdSchema.parse(id);
    const participant: Participant = {
      id: parsed,
      active: () => this.live.includes(participant) && this.count(parsed) === 1
    };

    return participant;
  }

  arrive(participant: Participant): void {
    if (this.live.includes(participant)) return;
    this.live.push(participant);
    if (this.count(participant.id) > 1)
      throw new Error(
        `Duplicate ${this.name} participant: ${participant.id}. No participant with this ID takes part.`
      );
  }

  private count(id: string): number {
    return this.live.filter((participant) => participant.id === id).length;
  }
}

export type Entry<T> = {
  readonly rank: number;
  readonly participant: Participant;
  readonly index: number;
  readonly value: T;
};

export class Registry<T> {
  private readonly entries = new Set<Entry<T>>();
  private next = 0;

  add(participant: Participant, rank: number, value: T): Entry<T> {
    const entry = { rank, participant, index: this.next++, value };
    this.entries.add(entry);

    return entry;
  }

  register(participant: Participant, rank: number, value: T): () => void {
    const entry = this.add(participant, rank, value);

    return () => this.remove(entry);
  }

  remove(entry: Entry<T>): void {
    this.entries.delete(entry);
  }

  ordered(): Entry<T>[] {
    return [...this.entries].filter((entry) => entry.participant.active()).sort(compareOrder);
  }

  take(): Entry<T>[] {
    const entries = this.ordered();
    for (const entry of entries) this.remove(entry);

    return entries;
  }

  has(entry: Entry<T>): boolean {
    return this.entries.has(entry);
  }
}

function compareOrder(a: Entry<unknown>, b: Entry<unknown>): number {
  if (a.rank !== b.rank) return a.rank - b.rank;
  if (a.participant.id !== b.participant.id) return a.participant.id < b.participant.id ? -1 : 1;

  return a.index - b.index;
}

export function uiNotify(ctx: NotifyContext): Notify | undefined {
  return ctx.hasUI ? (message, type) => ctx.ui.notify(message, type) : undefined;
}

export function report(
  notify: Notify | undefined,
  message: string,
  type: "warning" | "error"
): void {
  if (notify) notify(message, type);
  else if (type === "error") console.error(message);
  else console.warn(message);
}

export function reportFailure(
  notify: Notify | undefined,
  participant: Participant,
  what: string,
  error: unknown
): void {
  report(notify, `${participant.id}: ${what} failed: ${displayText(errorMessage(error))}`, "error");
}
