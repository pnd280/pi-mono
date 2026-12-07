import type { EventBus, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { errorMessage } from "@pi-mono/utils/errors";
import { z } from "zod";

import { displayText } from "../tui/terminal-text/index.ts";

export type Notify = (message: string, type: "warning" | "error") => void;

type NotifyContext = Pick<ExtensionContext, "hasUI"> & {
  ui: Pick<ExtensionContext["ui"], "notify">;
};

type Protocol = { readonly name: string; readonly version: number };

type Offer<Shared> = {
  readonly version: number;
  readonly shared: Shared;
  live(): boolean;
  warned(): boolean;
};

const participantIdSchema = z
  .string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/)
  .max(200);

const rankSchema = z.number();

export class Host {
  private readonly live = new WeakSet<object>();
  private anyLive = false;
  private warned = false;

  constructor(
    readonly protocol: Protocol,
    private readonly channel: string
  ) {}

  markLive(participant: object): boolean {
    if (this.live.has(participant)) return false;
    this.live.add(participant);
    this.anyLive = true;

    return true;
  }

  isLive(participant: object): boolean {
    return this.live.has(participant);
  }

  hasLive(): boolean {
    return this.anyLive;
  }

  disabled(events: EventBus): boolean {
    return offers(events, this.channel).some(
      (offer) => offer.version !== this.protocol.version && offer.live()
    );
  }

  warnIfDisabled(events: EventBus, notify: Notify | undefined): void {
    const found = offers(events, this.channel);
    if (found.some((offer) => offer.warned())) return;
    if (!found.some((offer) => offer.version !== this.protocol.version && offer.live())) return;
    this.warned = true;
    const { name } = this.protocol;
    report(
      notify,
      `@pi-mono/libs: extensions use different ${name} protocol versions, so each extension runs its own ${name} behaviour. Update them to one @pi-mono/libs release.`,
      "warning"
    );
  }

  hasWarned(): boolean {
    return this.warned;
  }
}

export function rendezvous<Shared>(
  events: EventBus,
  protocol: Protocol,
  install: (host: Host) => Shared
): Shared {
  const channel = `pi-mono:coordinator:${protocol.name}`;
  let offer = offers<Shared>(events, channel).find((answer) => answer.version === protocol.version);

  if (!offer) {
    const host = new Host(protocol, channel);
    offer = {
      version: protocol.version,
      shared: install(host),
      live: () => host.hasLive(),
      warned: () => host.hasWarned()
    };
  }

  const answer = offer;
  events.on(channel, (request: unknown) => {
    if (typeof request === "function") Reflect.apply(request, undefined, [answer]);
  });

  return answer.shared;
}

function offers<Shared>(events: EventBus, channel: string): Offer<Shared>[] {
  const found = new Set<Offer<Shared>>();
  events.emit(channel, (answer: Offer<Shared>) => {
    found.add(answer);
  });

  return [...found];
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

  constructor(private readonly host: Host) {}

  join(id: string): Participant {
    const parsed = participantIdSchema.parse(id);
    const participant: Participant = {
      id: parsed,
      active: () => this.host.isLive(participant) && this.count(parsed) === 1
    };

    return participant;
  }

  arrive(participant: Participant, events: EventBus, ctx: NotifyContext): void {
    if (!this.host.markLive(participant)) return;
    this.live.push(participant);
    this.host.warnIfDisabled(events, uiNotify(ctx));
    if (this.count(participant.id) > 1)
      throw new Error(
        `Duplicate ${this.host.protocol.name} participant: ${participant.id}. No participant with this ID takes part.`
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
    const entry = { rank: rankSchema.parse(rank), participant, index: this.next++, value };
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

  ordered(only?: Participant): Entry<T>[] {
    return [...this.entries]
      .filter((entry) => (only ? entry.participant === only : true) && entry.participant.active())
      .sort(compareOrder);
  }

  take(only?: Participant): Entry<T>[] {
    const entries = this.ordered(only);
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
