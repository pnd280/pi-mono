import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  getCurrentTools
} from "@earendil-works/pi-ai";
import {
  AgentSession,
  type AgentSessionRuntime,
  type ContextUsage,
  type ExtensionAPI
} from "@earendil-works/pi-coding-agent";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { createSdkWorkspace } from "@pi-mono/libs/validation/sdk-session";
import { it, vi } from "vite-plus/test";

import smartCompact from "../index.ts";
import { compactionResultType } from "../src/outcome.ts";
import { registerWorkTool, sdkRuntime } from "./sdk-session.ts";

function checkModelOverride(session: AgentSession, modelOverride: string | undefined) {
  assert.deepEqual(
    session.sessionManager
      .getBranch()
      .flatMap((entry) =>
        entry.type === "message" &&
        entry.message.role === "toolResult" &&
        entry.message.toolName === "compact"
          ? [entry.message.details]
          : []
      ),
    [{ scheduled: true, ...(modelOverride ? { modelOverride, thinkingLevel: "off" } : {}) }]
  );
}

it("continues through native SDK compaction, replacement, and reload", async () => {
  const { cwd, agentDir } = await createSdkWorkspace("pi-smart-compact-host-");
  const original: unknown = Reflect.get(
    AgentSession.prototype,
    "_compactBeforeNextAssistantResponse"
  );
  let runtime: AgentSessionRuntime | undefined;
  let mainRequests = 0;
  let workCalls = 0;
  let inspections = 0;
  let contextUsage: ContextUsage | undefined;
  const usageCases: (ContextUsage | undefined)[] = [
    { tokens: 50001, contextWindow: 200000, percent: 25.0005 },
    { tokens: null, contextWindow: 200000, percent: null },
    undefined
  ];
  let expectedMainModel = "scripted";
  let expectedSummaryModel = "summary";
  let summaries = 0;
  const errors: unknown[] = [];
  const instructions = "Keep HOST_FOCUS_MARKER and unfinished tests.";

  try {
    await writeFile(
      join(agentDir, "settings.json"),
      JSON.stringify({
        "ext.pi-smart-compact": {
          rules: [
            {
              match: "^smart-compact-fixture/",
              model: "smart-compact-fixture/summary",
              thinkingLevel: "off"
            }
          ]
        }
      })
    );
    const faux = fauxProvider({
      provider: "smart-compact-fixture",
      models: [{ id: "scripted" }, { id: "alternate" }, { id: "summary" }]
    });
    faux.setResponses(
      Array.from({ length: 20 }, () => async (context, options, _state, model) => {
        assert.equal(options?.headers?.["X-Host-Fixture"], "applied");

        if (getCurrentTools(context.messages).length === 0) {
          assert.equal(runtime?.session.isCompacting, true);
          assert.equal(runtime.session.isIdle, false);
          assert.equal(model.id, expectedSummaryModel);
          assert.equal(runtime.session.model?.id, expectedMainModel);
          const summaryPrompt = JSON.stringify(context.messages);
          assert.ok(!summaryPrompt.includes("smart-compact-fixture/summary:off"));
          assert.equal(summaryPrompt.split(`Additional focus: ${instructions}`).length, 2);
          summaries++;

          return fauxAssistantMessage("HOST_CHECKPOINT: finish the task.");
        }

        assert.equal(model.id, expectedMainModel);
        mainRequests++;
        if (mainRequests === 1)
          return fauxAssistantMessage(
            [fauxToolCall("context_window", {}), fauxToolCall("fixture_work", {})],
            { stopReason: "toolUse" }
          );
        if (mainRequests === 2)
          return fauxAssistantMessage(
            [fauxToolCall("compact", { instructions }), fauxToolCall("fixture_work", {})],
            { stopReason: "toolUse" }
          );
        assert.ok(JSON.stringify(context.messages).includes("HOST_CHECKPOINT"));

        return fauxAssistantMessage("HOST_FINISHED");
      })
    );

    const fixture = (pi: ExtensionAPI) => {
      pi.registerProvider(faux.provider);
      pi.on("before_provider_headers", (event) => {
        event.headers["X-Host-Fixture"] = "applied";
      });
      pi.on("tool_result", (event) => {
        if (event.toolName !== "context_window") return;
        inspections++;
        assert.equal(event.isError, false);
        assert.deepEqual(event.details, contextUsage);
      });
      registerWorkTool(pi, () => (++workCalls === 1 ? "OLD_WORK ".repeat(3000) : "Recent work."));
    };

    runtime = await sdkRuntime({
      cwd,
      agentDir,
      factories: [smartCompact, fixture],
      settings: {
        defaultProvider: "smart-compact-fixture",
        defaultModel: "scripted",
        defaultThinkingLevel: "off",
        compaction: { enabled: false, reserveTokens: 512, keepRecentTokens: 256 },
        retry: { enabled: false }
      },
      model: faux.getModel(),
      thinkingLevel: "off"
    });

    const bind = async (session: AgentSession) => {
      await session.bindExtensions({ mode: "print", onError: (error) => errors.push(error) });
      assert.ok(session.getActiveToolNames().includes("compact"));
      assert.ok(session.getActiveToolNames().includes("context_window"));
    };

    runtime.setRebindSession(bind);
    await bind(runtime.session);

    for (const [run, usage] of usageCases.entries()) {
      mainRequests = 0;
      workCalls = 0;
      contextUsage = usage;
      const getContextUsage = vi
        .spyOn(runtime.session, "getContextUsage")
        .mockReturnValue(contextUsage);
      await runtime.session.prompt("Inspect context usage, do the work, compact, and finish.");
      await vi.waitFor(() => assert.equal(runtime?.session.isIdle, true), {
        timeout: STEP_TIMEOUT_MS
      });
      getContextUsage.mockRestore();
      assert.equal(mainRequests, 3);
      assert.equal(runtime.session.isIdle, true);
      assert.equal(runtime.session.isCompacting, false);
      checkModelOverride(runtime.session, run < 2 ? "smart-compact-fixture/summary" : undefined);
      assert.equal(
        runtime.session.sessionManager.getBranch().filter((entry) => entry.type === "compaction")
          .length,
        1
      );
      assert.equal(
        runtime.session.sessionManager
          .getBranch()
          .filter(
            (entry) => entry.type === "custom_message" && entry.customType === compactionResultType
          ).length,
        0
      );

      if (run < 2) {
        await runtime.newSession();
        expectedMainModel = "alternate";
        await runtime.session.setModel(faux.getModel("alternate")!);
      }

      if (run === 1) {
        await writeFile(join(agentDir, "settings.json"), "{}");
        await runtime.session.reload();
        expectedSummaryModel = expectedMainModel;
      }
    }

    assert.equal(inspections, usageCases.length);
    assert.equal(summaries, 3);
    assert.deepEqual(errors, []);
  } finally {
    try {
      await runtime?.dispose();
    } finally {
      vi.restoreAllMocks();
    }
  }

  assert.equal(
    Reflect.get(AgentSession.prototype, "_compactBeforeNextAssistantResponse"),
    original
  );
});
