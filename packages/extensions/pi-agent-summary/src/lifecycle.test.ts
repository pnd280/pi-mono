import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  type FauxResponseFactory
} from "@earendil-works/pi-ai";
import type { AgentSession, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { joinLifecycle } from "@pi-mono/libs/lifecycle";
import { hostFixture } from "@pi-mono/libs/validation/interactive-host";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import { counterChannel } from "./counters.ts";
import agentSummary from "./index.ts";
import { milestoneChannel, summaryEntryType } from "./summary.ts";

const summaries = (session: AgentSession) =>
  session.sessionManager
    .getBranch()
    .flatMap((entry) =>
      entry.type === "custom" && entry.customType === summaryEntryType ? [entry.data] : []
    );

async function offlineModel(session: AgentSession) {
  const faux = fauxProvider({ provider: "summary-offline", models: [{ id: "offline" }] });
  session.modelRuntime.registerNativeProvider(faux.provider);
  await session.setModel(faux.getModel());

  return faux;
}

it("saves one summary per settled run, also when quit cancels it, and none for a run that starts during shutdown", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  let helper: ExtensionAPI | undefined;
  let duringShutdown: (() => Promise<void>) | undefined;
  let settledRuns = 0;
  const fixture = await hostFixture([
    (pi) => {
      helper = pi;
      joinLifecycle(pi, { id: "fixture" }).onSessionShutdown(
        () => {},
        async () => {
          const action = duringShutdown;
          duringShutdown = undefined;
          await action?.();
        }
      );
      pi.on("agent_settled", () => {
        settledRuns++;
      });
    },
    agentSummary
  ]);
  const { session } = fixture;
  const releases: (() => void)[] = [];
  const settlements: Promise<unknown>[] = [];
  let disposed = false;

  const start = (text: string) => {
    const prompt = session.prompt(text);
    settlements.push(Promise.allSettled([prompt]));

    return prompt;
  };

  const settled = (count: number) =>
    vi.waitFor(() => expect(settledRuns).toBe(count), { timeout: STEP_TIMEOUT_MS });

  const held = (during = () => {}) => {
    let entered = false;
    const release = Promise.withResolvers<void>();
    releases.push(release.resolve);

    const response: FauxResponseFactory = async (_context, options) => {
      options?.signal?.addEventListener("abort", () => release.resolve(), { once: true });
      during();
      entered = true;
      await release.promise;

      return fauxAssistantMessage("Held response");
    };

    return {
      response,
      entered: () => vi.waitFor(() => expect(entered).toBe(true), { timeout: STEP_TIMEOUT_MS }),
      release: release.resolve
    };
  };

  try {
    await fixture.bind();
    const faux = await offlineModel(session);
    session.setThinkingLevel("off");
    session.settingsManager.applyOverrides({ retry: { baseDelayMs: 1 } });

    const first = held(() => {
      helper?.events.emit(milestoneChannel, { text: "Published v1.2.0" });
      helper?.events.emit(counterChannel, {
        id: "tasks",
        verb: "delegated",
        singular: "task",
        plural: "tasks"
      });
    });
    faux.setResponses([
      fauxAssistantMessage([], { stopReason: "error", errorMessage: "503 overloaded" }),
      fauxAssistantMessage(fauxToolCall("write", { path: "first.txt", content: "first\n" })),
      first.response
    ]);
    const firstPrompt = start("First run");
    await first.entered();
    expect(vi.getTimerCount()).toBe(1);
    first.release();
    await firstPrompt;
    expect(vi.getTimerCount()).toBe(0);
    expect(summaries(session)).toHaveLength(1);
    expect(summaries(session)[0]).toHaveProperty("milestones");
    expect(summaries(session)[0]).toHaveProperty("counters");
    let secondRequest = "";
    faux.setResponses([
      (context) => {
        secondRequest = JSON.stringify(context.messages);

        return fauxAssistantMessage("Second response");
      }
    ]);
    await start("Second run");
    expect(secondRequest).toContain("First run");
    expect(secondRequest).toContain("Held response");
    expect(secondRequest).not.toContain("Published v1.2.0");
    expect(secondRequest).not.toContain("delegated");
    expect(secondRequest).not.toContain(summaryEntryType);
    expect(summaries(session)).toHaveLength(2);
    expect(summaries(session)[1]).not.toHaveProperty("milestones");
    expect(summaries(session)[1]).not.toHaveProperty("counters");

    faux.setResponses([fauxAssistantMessage("Late response")]);

    duringShutdown = async () => {
      helper?.sendUserMessage("Late run");
      await settled(3);
    };

    await session.reload();
    expect(session.messages.at(-1)).toMatchObject({
      role: "assistant",
      content: [{ type: "text", text: "Late response" }]
    });
    expect(vi.getTimerCount()).toBe(0);
    expect(summaries(session)).toHaveLength(2);

    faux.setResponses([fauxAssistantMessage("Third response")]);
    await start("Third run");
    expect(summaries(session)).toHaveLength(3);

    const last = held();
    faux.setResponses([last.response]);
    void start("Cancelled run");
    await last.entered();
    expect(vi.getTimerCount()).toBe(1);
    disposed = true;
    await fixture.dispose();
    expect(session.messages.at(-1)).toMatchObject({ role: "assistant", stopReason: "aborted" });
    expect(vi.getTimerCount()).toBe(0);
    expect(summaries(session)).toHaveLength(4);
  } finally {
    try {
      if (!disposed) await fixture.dispose();
    } finally {
      for (const release of releases) release();
      await Promise.all(settlements);
    }
  }
});

it("saves the summary of a settled run in RPC mode", async () => {
  const fixture = await hostFixture([agentSummary]);
  onTestFinished(() => fixture.dispose());
  const { session } = fixture;
  await session.bindExtensions({ mode: "rpc" });
  const faux = await offlineModel(session);
  faux.setResponses([fauxAssistantMessage("RPC response")]);
  await session.prompt("RPC run");
  expect(summaries(session)).toHaveLength(1);
});

it.each(["session_start", "session_shutdown"] as const)(
  "discards the active run and stops its timer on %s",
  async (type) => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const fixture = await hostFixture([agentSummary]);
    onTestFinished(() => fixture.dispose());
    const { session } = fixture;
    const runner = session.extensionRunner;
    await fixture.bind();
    await runner.emit({ type: "agent_start" });
    await runner.emit({
      type: "tool_execution_start",
      toolName: "bash",
      toolCallId: "before-reset",
      args: {}
    });
    expect(vi.getTimerCount()).toBe(1);
    await runner.emit({ type, reason: "new" });
    expect(vi.getTimerCount()).toBe(0);
    await runner.emit({ type: "agent_start" });
    await runner.emit({ type: "agent_settled", aborted: false });
    expect(summaries(session)).toEqual(
      type === "session_shutdown" ? [] : [expect.objectContaining({ bashCalls: 0 })]
    );
    expect(vi.getTimerCount()).toBe(0);
  }
);
