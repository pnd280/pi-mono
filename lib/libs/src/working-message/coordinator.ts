import type { EventBus } from "@earendil-works/pi-coding-agent";
import { z } from "zod";

import type { Host } from "../coordination/index.ts";
import { displayText, styledOutput } from "../tui/terminal-text/index.ts";

const componentSchema = z.object({
  id: z
    .string()
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/)
    .max(200),
  label: z.string().trim().min(1).max(200),
  contributor: z.string().trim().min(1).max(200)
});

export type WorkingMessageComponent = z.infer<typeof componentSchema>;

type WorkingMessageEntry = WorkingMessageComponent & { text: string };

export type WorkingMessageHandle = {
  setText(text?: string): void;
  dispose(): void;
};

type Writer = (text: string | undefined) => void;

export type Participant = { readonly events: EventBus };

type Item<Owner> = {
  readonly participant: Participant;
  readonly component: WorkingMessageComponent | undefined;
  readonly owner: Owner | undefined;
  text: string;
};

export function completeOrder(order: readonly string[], available: readonly string[]): string[] {
  return [...new Set([...order, ...[...available].sort()])];
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export class WorkingMessageCoordinator<Owner> {
  private readonly items = new Set<Item<Owner>>();
  private readonly writers = new Map<Participant, Writer | undefined>();
  private readonly written = new Map<Participant | undefined, string | undefined>();
  private readonly listeners = new Set<() => void>();
  private order: string[] = [];
  private stopped = false;
  private events: EventBus | undefined;

  constructor(private readonly host: Host) {}

  markLive(participant: Participant): void {
    if (this.host.markLive(participant)) this.events ??= participant.events;
  }

  register(
    participant: Participant,
    component: WorkingMessageComponent,
    owner: Owner
  ): WorkingMessageHandle {
    const parsed = componentSchema.parse(component);

    return this.track({ participant, component: parsed, owner, text: "" }, (text) =>
      oneLine(displayText(text))
    );
  }

  registerOverride(participant: Participant): WorkingMessageHandle {
    return this.track({ participant, component: undefined, owner: undefined, text: "" }, (text) =>
      oneLine(styledOutput(text))
    );
  }

  attach(participant: Participant, writer: Writer | undefined): void {
    if (this.stopped) return;
    this.writers.set(participant, writer);
    this.written.clear();
    this.publish();
  }

  start(order: readonly string[]): void {
    this.order = [...order];
  }

  setOrder(order: readonly string[]): void {
    this.order = [...order];
    this.publish();
  }

  snapshot(only?: Participant): WorkingMessageEntry[] {
    const components = this.components(only);

    return completeOrder(this.order, [...components.keys()]).flatMap((id) => {
      const item = components.get(id);

      return item?.component ? [{ ...item.component, text: item.text }] : [];
    });
  }

  duplicates(): string[] {
    return [...this.components(undefined)].flatMap(([id, item]) => (item ? [] : [id]));
  }

  owners(): { participant: Participant; owner: Owner }[] {
    return [...this.items].flatMap(({ participant, owner }) =>
      owner === undefined ? [] : [{ participant, owner }]
    );
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  }

  shutdown(): void {
    if (this.stopped) return;
    this.items.clear();
    this.publish();
    this.stopped = true;
    this.writers.clear();
    this.listeners.clear();
  }

  private track(item: Item<Owner>, normalize: (text: string) => string): WorkingMessageHandle {
    if (this.stopped) throw new Error("Working-message runtime has stopped.");
    this.items.add(item);
    this.publish();

    return {
      setText: (text) => {
        if (!this.items.has(item)) return;
        const normalized = normalize(text ?? "");
        if (item.text === normalized) return;
        item.text = normalized;

        if (!item.component) {
          this.items.delete(item);
          this.items.add(item);
        }

        this.publish();
      },
      dispose: () => {
        if (this.items.delete(item)) this.publish();
      }
    };
  }

  private components(only: Participant | undefined): Map<string, Item<Owner> | undefined> {
    const components = new Map<string, Item<Owner> | undefined>();

    for (const item of this.items)
      if (item.component && this.shows(item, only))
        components.set(item.component.id, components.has(item.component.id) ? undefined : item);

    return components;
  }

  private shows(item: Item<Owner>, only: Participant | undefined): boolean {
    return (only === undefined || item.participant === only) && this.host.isLive(item.participant);
  }

  private text(only: Participant | undefined): string | undefined {
    let text = this.snapshot(only)
      .map((entry) => entry.text)
      .filter(Boolean)
      .join(" · ");
    for (const item of this.items)
      if (!item.component && item.text && this.shows(item, only)) text = item.text;

    return text || undefined;
  }

  private alone(): boolean {
    return this.events !== undefined && this.host.disabled(this.events);
  }

  private publish(): void {
    if (this.alone())
      for (const [participant, writer] of this.writers)
        this.write(participant, writer, this.text(participant));
    else {
      const [writer] = this.writers.values();
      this.write(undefined, writer, this.text(undefined));
    }

    for (const listener of this.listeners) listener();
  }

  private write(
    scope: Participant | undefined,
    writer: Writer | undefined,
    text: string | undefined
  ): void {
    if (!writer || (this.written.has(scope) && this.written.get(scope) === text)) return;
    this.written.set(scope, text);
    writer(text);
  }
}
