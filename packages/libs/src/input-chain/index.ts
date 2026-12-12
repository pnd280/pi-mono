import type {
  ExtensionAPI,
  ExtensionContext,
  ExtensionHandler,
  InputEvent,
  InputEventResult
} from "@earendil-works/pi-coding-agent";

import {
  Emissions,
  Registry,
  Roster,
  rendezvous,
  reportFailure,
  uiNotify
} from "../coordination/index.ts";

type InputChainAPI = Pick<ExtensionAPI, "events" | "on">;

type InputObserver = ExtensionHandler<InputEvent>;

type InputTransform = ExtensionHandler<InputEvent, InputEventResult>;

type InputChainParticipant = {
  observe(observer: InputObserver): () => void;
  transform(rank: number, transform: InputTransform): () => void;
};

type Shared = {
  roster: Roster;
  emissions: Emissions;
  observers: Registry<InputObserver>;
  transforms: Registry<InputTransform>;
};

const protocol = { name: "input-chain", version: 2 };

export function joinInputChain(pi: InputChainAPI, options: { id: string }): InputChainParticipant {
  const shared = rendezvous(pi.events, protocol, (): Shared => ({
    roster: new Roster(protocol.name),
    emissions: new Emissions(),
    observers: new Registry(),
    transforms: new Registry()
  }));
  const participant = shared.roster.join(options.id);
  pi.on("session_start", () => shared.roster.arrive(participant));
  pi.on("input", (event, ctx) =>
    shared.emissions.first(ctx) ? runChain(shared, event, ctx) : undefined
  );

  return {
    observe: (observer) => shared.observers.register(participant, 0, observer),
    transform: (rank, transform) => shared.transforms.register(participant, rank, transform)
  };
}

async function runChain(
  shared: Shared,
  event: InputEvent,
  ctx: ExtensionContext
): Promise<InputEventResult> {
  const notify = uiNotify(ctx);

  for (const entry of shared.observers.ordered()) {
    if (!shared.observers.has(entry)) continue;

    try {
      await entry.value(inputEvent(event, event.text, event.images), ctx);
    } catch (error) {
      reportFailure(notify, entry.participant, "input observer", error);
    }
  }

  let text = event.text;
  let images = event.images;

  for (const entry of shared.transforms.ordered()) {
    if (!shared.transforms.has(entry)) continue;

    try {
      const result = await entry.value(inputEvent(event, text, images), ctx);
      if (result?.action === "handled") return result;

      if (result?.action === "transform") {
        text = result.text;
        images = result.images ?? images;
      }
    } catch (error) {
      reportFailure(notify, entry.participant, "input transform", error);
    }
  }

  if (text === event.text && images === event.images) return { action: "continue" };

  return images ? { action: "transform", text, images } : { action: "transform", text };
}

function inputEvent(original: InputEvent, text: string, images: InputEvent["images"]): InputEvent {
  const event: InputEvent = { type: "input", text, source: original.source };
  if (images) event.images = images;
  if (original.streamingBehavior) event.streamingBehavior = original.streamingBehavior;

  return event;
}
