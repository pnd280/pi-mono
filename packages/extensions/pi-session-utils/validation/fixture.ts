import { fauxProvider } from "@earendil-works/pi-ai";
import { SessionManager, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createFixtureMessage } from "@pi-mono/libs/validation/provider";

export default function fixture(pi: ExtensionAPI): void {
  pi.registerProvider(fauxProvider({ provider: "fixture", models: [{ id: "offline" }] }).provider);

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
}
