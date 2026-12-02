import {
  createAssistantMessageEventStream,
  type Api,
  type AssistantMessage,
  type AssistantMessageEventStream,
  type Model,
  type StopReason,
  type Usage
} from "@earendil-works/pi-ai";
import { errorMessage } from "@pi-mono/utils/errors";

type FixtureModel = Pick<Model<Api>, "api" | "provider" | "id">;

type CompletionReason = Extract<StopReason, "stop" | "length" | "toolUse">;

export function zeroUsage(): Usage {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
  };
}

export function createFixtureMessage(
  model: FixtureModel,
  timestamp = Date.now()
): AssistantMessage {
  return {
    role: "assistant",
    api: model.api,
    provider: model.provider,
    model: model.id,
    content: [],
    timestamp,
    stopReason: "stop",
    usage: zeroUsage()
  };
}

export type FixtureStreamContext = {
  message: AssistantMessage;
  events: AssistantMessageEventStream;
  text: (text: string) => void;
};

type FixtureStreamOptions = {
  model: FixtureModel;
  signal?: AbortSignal | undefined;
  run: (context: FixtureStreamContext) => Promise<CompletionReason>;
};

export function createFixtureStream({
  model,
  signal,
  run
}: FixtureStreamOptions): AssistantMessageEventStream {
  const events = createAssistantMessageEventStream();
  const message = createFixtureMessage(model);
  message.stopReason = "pending";

  void (async () => {
    try {
      signal?.throwIfAborted();
      events.push({ type: "start", partial: message });
      const reason = await run({
        message,
        events,
        text(text) {
          const contentIndex = message.content.length;
          const block = { type: "text" as const, text: "" };
          message.content.push(block);
          events.push({ type: "text_start", contentIndex, partial: message });
          block.text = text;
          events.push({ type: "text_delta", contentIndex, delta: text, partial: message });
          events.push({ type: "text_end", contentIndex, content: text, partial: message });
        }
      });
      signal?.throwIfAborted();
      message.stopReason = reason;
      events.push({ type: "done", reason, message });
    } catch (error) {
      const reason = signal?.aborted ? "aborted" : "error";
      message.stopReason = reason;
      message.errorMessage = errorMessage(error);
      events.push({ type: "error", reason, error: message });
    } finally {
      events.end();
    }
  })();

  return events;
}
