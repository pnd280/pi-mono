import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { contentText, fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export const stallAbortFile = "stall-title-abort.json";

export default function fixtureProvider(pi: ExtensionAPI): void {
  const titleStarted = Promise.withResolvers<void>();
  const titleGenerated = Promise.withResolvers<void>();
  const faux = fauxProvider({
    provider: "title-fixture",
    models: [{ id: "active" }, { id: "title" }]
  });
  faux.setResponses(
    Array.from({ length: 4 }, () => async (context, options, _state, model) => {
      const user = context.messages.find(({ role }) => role === "user");
      const stalled = contentText(user?.content ?? "").includes("stall-title");

      if (model.id === "active") {
        if (stalled) await titleStarted.promise;
        else {
          await titleGenerated.promise;
          await new Promise((resolve) => setImmediate(resolve));
        }

        return fauxAssistantMessage("Fixture reply");
      }

      titleStarted.resolve();

      if (stalled) {
        await new Promise<void>((resolve) => {
          const release = () => {
            const reason: unknown = options?.signal?.reason;
            writeFileSync(
              join(process.cwd(), stallAbortFile),
              JSON.stringify(
                reason instanceof Error ? { name: reason.name, message: reason.message } : reason
              )
            );
            resolve();
          };

          if (options?.signal?.aborted) release();
          else options?.signal?.addEventListener("abort", release, { once: true });
        });

        return fauxAssistantMessage("", { stopReason: "aborted" });
      }

      titleGenerated.resolve();

      return fauxAssistantMessage("Offline session title");
    })
  );
  pi.registerProvider(faux.provider);
}
