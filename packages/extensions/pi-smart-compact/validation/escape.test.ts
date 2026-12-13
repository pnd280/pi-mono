import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  getCurrentTools
} from "@earendil-works/pi-ai";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { hostFixture } from "@pi-mono/libs/validation/interactive-host";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { Type } from "typebox";
import { expect, it, onTestFinished } from "vite-plus/test";

import smartCompact from "../index.ts";
import { compactionResultType } from "../src/outcome.ts";
import { summaryModelEntryType } from "../src/summary-model-entry.ts";

function within<T>(promise: Promise<T>, step: string): Promise<T> {
  const deadline = AbortSignal.timeout(STEP_TIMEOUT_MS);

  return Promise.race([
    promise,
    new Promise<never>((_resolve, reject) => {
      deadline.addEventListener("abort", () => reject(new Error(`Timed out waiting for ${step}.`)));
    })
  ]);
}

it("cancels a tool-requested compaction on Escape and continues the run", async () => {
  let workCalls = 0;
  const fixture = await hostFixture([
    smartCompact,
    (pi) =>
      pi.registerTool({
        name: "fixture_work",
        label: "Fixture work",
        description: "Offline fixture",
        parameters: Type.Object({}),
        execute: async () => ({
          content: [{ type: "text", text: ++workCalls === 1 ? "OLD_WORK ".repeat(3000) : "Done." }],
          details: undefined
        })
      })
  ]);
  onTestFinished(fixture.dispose);
  const { host, session, terminal } = fixture;
  const faux = fauxProvider();
  session.modelRuntime.registerNativeProvider(faux.provider);
  await session.setModel(faux.getModel());

  const summarizing = Promise.withResolvers<void>();
  const conversation: string[] = [];
  let summaries = 0;
  faux.setResponses(
    Array.from({ length: 6 }, () => async (context, options) => {
      if (getCurrentTools(context.messages).length === 0) {
        summaries++;
        const aborted = new Promise((resolve) => {
          options?.signal?.addEventListener("abort", resolve, { once: true });
        });
        summarizing.resolve();
        await aborted;

        return fauxAssistantMessage("SUMMARY_AFTER_ABORT");
      }

      conversation.push(JSON.stringify(context.messages));
      if (conversation.length === 1)
        return fauxAssistantMessage([fauxToolCall("fixture_work", {})], { stopReason: "toolUse" });
      if (conversation.length === 2)
        return fauxAssistantMessage(
          [fauxToolCall("compact", {}), fauxToolCall("fixture_work", {})],
          { stopReason: "toolUse" }
        );

      return fauxAssistantMessage("RUN_FINISHED");
    })
  );

  const { send: input, prompts } = await fixture.start({ submit: true });
  session.settingsManager.applyOverrides({
    compaction: { enabled: false, reserveTokens: 512, keepRecentTokens: 256 }
  });

  for (const key of "Do the work, compact, and finish.") input(key);
  input("\r");
  await within(summarizing.promise, "the summary request");
  expect(session.isCompacting).toBe(true);
  expect(prompts).toHaveLength(1);

  input("\x1b");
  await within(prompts[0]!, "the run to settle");

  expect(summaries).toBe(1);
  expect(conversation).toHaveLength(3);
  expect(conversation[2]).toContain("OLD_WORK");
  expect(conversation[2]).toContain("Compaction cancelled. Existing context was preserved.");
  expect(session.messages.at(-1)).toMatchObject({ role: "assistant", stopReason: "stop" });
  const branch = session.sessionManager.getBranch();
  expect(branch.filter((entry) => entry.type === "compaction")).toEqual([]);
  expect(
    branch.filter((entry) => entry.type === "custom" && entry.customType === summaryModelEntryType)
  ).toEqual([]);
  expect(
    branch.filter(
      (entry) => entry.type === "custom_message" && entry.customType === compactionResultType
    )
  ).toMatchObject([{ details: { status: "cancelled" } }]);
  host.renderer.renderNow();
  const screen = host.ui.render(terminal.columns).map(stripTerminalSequences).join("\n");
  expect(screen).toContain("Compaction cancelled. Existing context was preserved.");
  expect(screen).toContain("RUN_FINISHED");
});
