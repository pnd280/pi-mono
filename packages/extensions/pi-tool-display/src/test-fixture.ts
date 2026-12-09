import type { AssistantMessage } from "@earendil-works/pi-ai";
import { createFixtureMessage } from "@pi-mono/libs/validation/provider";

export function assistantMessage(
  content: AssistantMessage["content"],
  timestamp = 1
): AssistantMessage {
  return {
    ...createFixtureMessage(
      { api: "anthropic-messages", provider: "fixture", id: "offline" },
      timestamp
    ),
    content,
    stopReason: "toolUse"
  };
}
