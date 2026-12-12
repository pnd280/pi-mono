import type {
  BeforeAgentStartEvent,
  ExtensionAPI,
  ExtensionContext
} from "@earendil-works/pi-coding-agent";

import {
  Emissions,
  Registry,
  Roster,
  rendezvous,
  reportFailure,
  uiNotify,
  type Participant
} from "../coordination/index.ts";

export type PromptPartsAPI = Pick<ExtensionAPI, "events" | "on">;

type PromptPart = (ctx: ExtensionContext, event: BeforeAgentStartEvent) => string | undefined;

type PromptPartsParticipant = {
  hold(pending: PromiseLike<unknown>): void;
  part(rank: number, part: PromptPart): () => void;
};

type Shared = {
  roster: Roster;
  emissions: Emissions;
  parts: Registry<PromptPart>;
  holds: Map<Promise<void>, Participant>;
};

const protocol = { name: "prompt-parts", version: 2 };

const separator = "\n\n";

export function joinPromptParts(
  pi: PromptPartsAPI,
  options: { id: string }
): PromptPartsParticipant {
  const shared = rendezvous(pi.events, protocol, (): Shared => ({
    roster: new Roster(protocol.name),
    emissions: new Emissions(),
    parts: new Registry(),
    holds: new Map()
  }));
  const participant = shared.roster.join(options.id);
  pi.on("session_start", () => shared.roster.arrive(participant));
  pi.on("before_agent_start", async (event, ctx) => {
    if (shared.emissions.first(ctx)) await appendParts(shared, event, ctx);
  });

  return {
    hold: (pending) => {
      const settled = Promise.resolve(pending).then(
        () => undefined,
        () => undefined
      );
      shared.holds.set(settled, participant);
      void settled.then(() => shared.holds.delete(settled));
    },
    part: (rank, part) => shared.parts.register(participant, rank, part)
  };
}

async function appendParts(
  shared: Shared,
  event: BeforeAgentStartEvent,
  ctx: ExtensionContext
): Promise<void> {
  await settleHolds(shared.holds);
  const notify = uiNotify(ctx);
  const texts: string[] = [];

  for (const entry of shared.parts.ordered()) {
    if (!shared.parts.has(entry)) continue;

    try {
      const text = entry.value(ctx, event);
      if (text) texts.push(text);
    } catch (error) {
      reportFailure(notify, entry.participant, "prompt part", error);
    }
  }

  if (texts.length === 0) return;
  const options = event.systemPromptOptions;
  options.appendSystemPrompt = [options.appendSystemPrompt, ...texts]
    .filter((text) => text !== "")
    .join(separator);
}

async function settleHolds(holds: Map<Promise<void>, Participant>): Promise<void> {
  for (;;) {
    const pending = [...holds].flatMap(([settled, participant]) =>
      participant.active() ? [settled] : []
    );
    if (pending.length === 0) return;
    await Promise.all(pending);
  }
}
