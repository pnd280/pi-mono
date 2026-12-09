import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import type { Component } from "@earendil-works/pi-tui";
import { hostFixture } from "@pi-mono/libs/validation/interactive-host";
import { expect, it, onTestFinished } from "vite-plus/test";

import abortGuard from "../index.ts";

type InputHost = Awaited<ReturnType<typeof hostFixture>>["host"] & {
  ui: { getFocusedComponent(): Component | null };
  setupKeyHandlers(): void;
};

it("keeps a running agent on the first Escape and its repeat, and aborts it on the second", async () => {
  const fixture = await hostFixture([abortGuard]);
  onTestFinished(fixture.dispose);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const host = fixture.host as InputHost;
  host.setupKeyHandlers();
  await fixture.bind();
  const { session } = fixture;
  const faux = fauxProvider();
  session.modelRuntime.registerNativeProvider(faux.provider);
  await session.setModel(faux.getModel());

  let signal: AbortSignal | undefined;
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  faux.setResponses([
    async (_context, options) => {
      signal = options?.signal;
      const aborted = new Promise((resolve) => {
        options?.signal?.addEventListener("abort", resolve, { once: true });
      });
      entered();
      await aborted;

      return fauxAssistantMessage("Offline response");
    }
  ]);
  const run = session.prompt("Keep working");
  await started;
  const send = (data: string) => host.ui.getFocusedComponent()?.handleInput?.(data);

  send("\u001b");
  send("\u001b[27;1:2u");
  expect(signal?.aborted).toBe(false);
  expect(session.isStreaming).toBe(true);
  send("\u001b");
  expect(signal?.aborted).toBe(true);
  await run;
  expect(session.isStreaming).toBe(false);
  expect(session.messages.at(-1)).toMatchObject({ role: "assistant", stopReason: "aborted" });
});
