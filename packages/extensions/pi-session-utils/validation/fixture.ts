import {
  contentText,
  fauxAssistantMessage,
  fauxProvider,
  type Message
} from "@earendil-works/pi-ai";
import { SessionManager, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { createFixtureMessage } from "@pi-mono/libs/validation/provider";

export const FIXTURE_TITLE = "Offline fixture title";

const userTexts = (messages: readonly Message[]) =>
  messages.flatMap((message) => (message.role === "user" ? [contentText(message.content)] : []));

export default function fixture(pi: ExtensionAPI): void {
  const faux = fauxProvider({ provider: "fixture", models: [{ id: "offline" }, { id: "title" }] });
  faux.setResponses(
    Array.from(
      { length: 20 },
      () => (context, _options, _state, model) =>
        fauxAssistantMessage(
          model.id === "title" ? FIXTURE_TITLE : `Seen: ${userTexts(context.messages).join(" | ")}`
        )
    )
  );
  pi.registerProvider(faux.provider);

  const scratch = SessionManager.inMemory();
  scratch.appendCustomEntry("fixture-scratch", {});
  scratch.buildSessionContext();

  pi.registerCommand("fixture-append", {
    handler: async (_args, ctx) => {
      if (!(ctx.sessionManager instanceof SessionManager))
        throw new Error("Expected a live session manager");
      const message = createFixtureMessage({
        api: "openai-completions",
        provider: "fixture",
        id: "offline"
      });
      message.content = [{ type: "text", text: "Offline fixture response" }];
      ctx.sessionManager.appendMessage(message);
    }
  });
  pi.registerCommand("fixture-reload", {
    handler: async (_args, ctx) => {
      await ctx.reload();
    }
  });
  pi.registerCommand("fixture-await-name", {
    handler: async () => {
      const deadline = Date.now() + STEP_TIMEOUT_MS / 2;
      while (!pi.getSessionName() && Date.now() < deadline)
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
  });
}
