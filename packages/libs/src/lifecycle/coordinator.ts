import type {
  AgentStartEvent,
  ExtensionContext,
  SessionShutdownEvent,
  SessionStartEvent
} from "@earendil-works/pi-coding-agent";

import {
  Emissions,
  Registry,
  Roster,
  reportFailure,
  uiNotify,
  type Entry,
  type Participant
} from "../coordination/index.ts";
import { resolveShortcutClaims, type ShortcutClaim, type ShortcutOptions } from "./shortcuts.ts";

type StartupAction = (ctx: ExtensionContext) => Promise<void> | void;

type StartupArrival = {
  commit(rank: number, action: StartupAction): void;
  claimShortcut(key: string, options: ShortcutOptions): void;
};

export type StartupHandler = (
  event: SessionStartEvent,
  ctx: ExtensionContext,
  arrival: StartupArrival
) => Promise<void> | void;

type Barrier = {
  readonly commits: Registry<StartupAction>;
  readonly claims: Registry<ShortcutClaim>;
};

export class LifecycleCoordinator {
  readonly roster = new Roster("lifecycle");
  private readonly opened = new Emissions();
  private readonly closed = new Emissions();
  private readonly revokers = new Registry<() => void>();
  private readonly phases = new WeakMap<
    object,
    Map<Entry<() => void>, { error: unknown } | undefined>
  >();
  private readonly marks = new WeakMap<object, number>();
  private barrier: Barrier = newBarrier();
  private readonly shortcuts = new Map<string, ShortcutOptions["handler"]>();

  open(participant: Participant, ctx: ExtensionContext): void {
    if (this.opened.first(ctx)) {
      this.barrier = newBarrier();
      this.shortcuts.clear();
    }

    this.roster.arrive(participant);
  }

  async startup(
    participant: Participant,
    registerShortcut: ShortcutClaim["registerShortcut"],
    event: SessionStartEvent,
    ctx: ExtensionContext,
    handler: StartupHandler
  ): Promise<void> {
    const barrier = this.barrier;
    let open = true;

    const assertOpen = () => {
      if (!open) throw new Error(`${participant.id}: startup arrival has already settled.`);
    };

    try {
      await handler(event, ctx, {
        commit: (rank, action) => {
          assertOpen();
          barrier.commits.add(participant, rank, action);
        },
        claimShortcut: (key, options) => {
          assertOpen();
          barrier.claims.add(participant, 0, { key, options, registerShortcut });
        }
      });
    } finally {
      open = false;
    }
  }

  async close(ctx: ExtensionContext): Promise<void> {
    if (!this.closed.first(ctx)) return;
    const notify = uiNotify(ctx);
    resolveShortcutClaims(this.barrier.claims.take(), this.shortcuts, notify);

    for (const entry of this.barrier.commits.take()) {
      try {
        await entry.value(ctx);
      } catch (error) {
        reportFailure(notify, entry.participant, "session_start commit", error);
      }
    }
  }

  revoke(own: Entry<() => void>, event: SessionShutdownEvent): { error: unknown } | undefined {
    let ran = this.phases.get(event);

    if (!ran) {
      ran = new Map();
      for (const entry of this.revokers.ordered())
        if (this.revokers.has(entry)) ran.set(entry, runRevoke(entry));
      this.phases.set(event, ran);
    }

    if (!ran.has(own) && this.revokers.has(own)) ran.set(own, runRevoke(own));

    return ran.get(own);
  }

  addRevoker(participant: Participant, revoke: () => void): Entry<() => void> {
    return this.revokers.add(participant, 0, revoke);
  }

  removeRevoker(entry: Entry<() => void>): void {
    this.revokers.remove(entry);
  }

  mark(event: AgentStartEvent): number {
    let at = this.marks.get(event);

    if (at === undefined) {
      at = performance.now();
      this.marks.set(event, at);
    }

    return at;
  }
}

function newBarrier(): Barrier {
  return { commits: new Registry(), claims: new Registry() };
}

function runRevoke(entry: Entry<() => void>): { error: unknown } | undefined {
  try {
    entry.value();

    return undefined;
  } catch (error) {
    return { error };
  }
}
