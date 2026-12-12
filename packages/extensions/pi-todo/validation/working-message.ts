import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

import {
  contentText,
  fauxToolCall,
  type ProviderStreams,
  type StreamOptions
} from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createFixtureProvider, createFixtureStream } from "@pi-mono/libs/validation/provider";
import { registerWorkingMessage } from "@pi-mono/libs/working-message";

const pagingPlan = [
  { action: "clear" },
  ...Array.from({ length: 40 }, (_, index) => ({
    action: "create",
    subject: `Paging todo ${index + 1}`,
    description: Array.from(
      { length: 80 },
      (_, line) => `Todo ${index + 1} detail line ${line + 1}`
    ).join("\n")
  }))
];

const pagingTranscript = Array.from(
  { length: 100 },
  (_, index) => `Transcript line ${index + 1}`
).join("\n");

export default function workingMessageFixture(pi: ExtensionAPI): void {
  const status = registerWorkingMessage(pi, {
    id: "fixture.status",
    label: "Other status",
    contributor: "fixture"
  });
  registerWorkingMessage(pi, {
    id: "fixture.inactive",
    label: "Inactive component",
    contributor: "fixture"
  });
  pi.on("session_start", (_event, ctx) => {
    status.setText("Other status");
    ctx.ui.setWidget("fixture.widget", ["Fixture widget"]);
  });
  pi.registerCommand("fixture-status", {
    description: "Set the other contribution; empty arguments clear it",
    handler: async (args) => {
      status.setText(args);
    }
  });
  const plan = [
    { action: "clear" },
    {
      action: "create",
      subject: "Validate working messages",
      inProgressLabel: "Checking composition"
    },
    { action: "update", id: 1, status: "in_progress" }
  ];
  const stream: ProviderStreams["stream"] = (model, context, { signal }: StreamOptions = {}) =>
    createFixtureStream({
      model,
      signal,
      async run({ message, events, text }) {
        let userIndex = context.messages.length - 1;
        while (userIndex >= 0 && context.messages[userIndex]?.role !== "user") userIndex--;
        const user = context.messages[userIndex];
        const prompt = user?.role === "user" ? contentText(user.content).trim() : "";
        const completed = context.messages
          .slice(userIndex + 1)
          .filter((item) => item.role === "toolResult").length;
        let steps: { action: string }[] = [];
        if (prompt === "pages") steps = pagingPlan;
        else if (prompt === "seed") steps = plan;
        const args = steps[completed];

        if (args) {
          const call = fauxToolCall("todo", args, { id: randomUUID() });
          message.content.push(call);
          events.push({ type: "toolcall_start", contentIndex: 0, partial: message });
          events.push({ type: "toolcall_end", contentIndex: 0, toolCall: call, partial: message });

          return "toolUse";
        }

        if (prompt === "hold") await delay(30_000, undefined, { signal });
        text(
          prompt === "pages"
            ? pagingTranscript
            : "Offline fixture: seed creates an active todo; pages creates 40 long todos; hold runs for 30 seconds (Esc cancels)."
        );

        return "stop";
      }
    });
  pi.registerProvider(
    createFixtureProvider({
      id: "working-message-fixture",
      stream,
      models: [{ id: "offline", name: "Offline working-message fixture" }]
    })
  );
}
