import { setTimeout as delay } from "node:timers/promises";

import { contentText, type ProviderStreams } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createFixtureProvider, createFixtureStream } from "@pi-mono/libs/validation/provider";

import { pagingTranscript } from "./paging.ts";

export default function provider(pi: ExtensionAPI) {
  const stream: ProviderStreams["stream"] = (model, context, options) =>
    createFixtureStream({
      model,
      signal: options?.signal,
      async run({ text }) {
        await delay(500, undefined, { signal: options?.signal });
        const user = context.messages.filter((message) => message.role === "user").at(-1);
        text(
          user?.role === "user" && contentText(user.content).trim() === "pages"
            ? pagingTranscript
            : "Offline fixture completed."
        );

        return "stop";
      }
    });

  pi.registerProvider(
    createFixtureProvider({
      id: "prompt-fixture",
      stream,
      models: [{ id: "offline", name: "Offline prompt fixture" }]
    })
  );
}
