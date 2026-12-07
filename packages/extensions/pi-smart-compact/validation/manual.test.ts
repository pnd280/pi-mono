import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { contentText, fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import type { SessionManager } from "@earendil-works/pi-coding-agent";
import {
  AgentSession,
  type AgentSessionEvent,
  type AgentSessionRuntime,
  type ExtensionAPI
} from "@earendil-works/pi-coding-agent";
import { createSdkWorkspace } from "@pi-mono/libs/validation/sdk-session";
import { it, vi } from "vite-plus/test";

import smartCompact from "../index.ts";
import type { CompactSettings } from "../src/config.ts";
import { summaryModelEntryType } from "../src/summary-model-entry.ts";
import { sdkRuntime, seedHistory } from "./sdk-session.ts";

const override = {
  rules: [{ match: "^manual-fixture/main$", model: "manual-fixture/summary", thinkingLevel: "low" }]
} satisfies CompactSettings;
const instructions = "Preserve MANUAL_FOCUS_MARKER.";
const fileFocus = "Preserve FILE_FOCUS_MARKER.";
const combinedFocus = "Preserve FILE_FOCUS_MARKER.\n\nPreserve MANUAL_FOCUS_MARKER.";

type SummarySelection = { model: "main" | "summary"; thinkingLevel: "high" | "low" };

const nativeSummary: SummarySelection = { model: "main", thinkingLevel: "high" };
const dedicatedSummary: SummarySelection = { model: "summary", thinkingLevel: "low" };
const lowerThinking: SummarySelection = { model: "main", thinkingLevel: "low" };
const cases: {
  name: string;
  config: CompactSettings;
  manual?: SummarySelection;
  automatic?: SummarySelection;
  focusFile?: true;
  error?: RegExp;
  summaries?: number;
}[] = [
  {
    name: "automatic only",
    config: { ...override, applyToAuto: true },
    automatic: dedicatedSummary
  },
  {
    name: "thinking only",
    config: {
      rules: [{ match: "", thinkingLevel: "low" }],
      applyToManual: true,
      applyToAuto: true
    },
    manual: lowerThinking,
    automatic: lowerThinking
  },
  {
    name: "retry",
    config: { ...override, applyToManual: true },
    manual: dedicatedSummary,
    focusFile: true,
    summaries: 2
  },
  {
    name: "unrelated summary",
    config: { ...override, applyToManual: true, applyToAuto: true },
    manual: dedicatedSummary,
    automatic: dedicatedSummary,
    focusFile: true
  },
  { name: "late abort with retained append", config: {}, error: /cancelled|aborted/i },
  {
    name: "missing model",
    config: { rules: [{ match: "", model: "missing/model" }], applyToManual: true },
    error: /model is unavailable/,
    summaries: 0
  }
];

it.each(cases)(
  "SDK manual and automatic compaction: $name",
  async ({
    name,
    config,
    manual = nativeSummary,
    automatic = nativeSummary,
    focusFile,
    error,
    summaries = 1
  }) => {
    const { cwd, agentDir } = await createSdkWorkspace("pi-manual-compact-");
    const settingsPath = join(agentDir, "settings.json");
    const originalSummary: unknown = Reflect.get(AgentSession.prototype, "_runDefaultCompaction");
    let runtime: AgentSessionRuntime | undefined;
    let reloaded = false;
    let expected: {
      selection: SummarySelection;
      focus: string | undefined;
      reason: "manual" | "threshold" | "overflow";
    } = { selection: manual, focus: focusFile ? combinedFocus : instructions, reason: "manual" };

    let summaryRequests = 0;
    let unrelatedRequests = 0;
    let unrelatedSummaries = 0;
    let lateRequests = 0;
    let retained:
      | {
          stream: AgentSession["agent"]["streamFunction"];
          context: Parameters<AgentSession["agent"]["streamFunction"]>[1];
          signal: AbortSignal;
        }
      | undefined;
    const unrelated = new AbortController();
    const unrelatedSummary = new AbortController();
    const errors: unknown[] = [];

    try {
      await writeFile(
        settingsPath,
        JSON.stringify({
          "ext.pi-smart-compact": focusFile
            ? { ...config, compactionInstructionsFile: "focus.txt" }
            : config
        })
      );
      await writeFile(join(agentDir, "focus.txt"), `${fileFocus}\n`);
      const faux = fauxProvider({
        provider: "manual-fixture",
        models: [
          { id: "main", reasoning: true },
          { id: "summary", reasoning: true, maxTokens: 128 }
        ]
      });
      faux.setResponses(
        Array.from({ length: 16 }, () => async (context, options, _state, model) => {
          assert.ok(runtime);
          assert.equal(options?.headers?.["X-Manual-Fixture"], "applied");

          const prompt = context.messages
            .filter((message) => message.role === "user")
            .map((message) => contentText(message.content))
            .join("\n");

          if (options.signal === unrelatedSummary.signal) {
            unrelatedSummaries++;
            assert.equal(model.id, "main");
            assert.ok(prompt.endsWith(`Additional focus: ${instructions}`));

            return fauxAssistantMessage("Unrelated summary");
          }

          if (options.signal === unrelated.signal || options.signal === retained?.signal) {
            if (options.signal === unrelated.signal) unrelatedRequests++;
            else lateRequests++;
            assert.equal(model.id, "main");
            assert.equal(options.reasoning, "medium");

            return fauxAssistantMessage("Unrelated response");
          }

          summaryRequests++;
          assert.equal(model.id, expected.selection.model);
          assert.equal(options.reasoning, expected.selection.thinkingLevel);
          assert.equal(runtime.session.model?.id, "main");
          assert.equal(runtime.session.thinkingLevel, "high");
          assert.equal(runtime.session.isCompacting, true);
          const focus = expected.focus;
          if (focus) assert.ok(prompt.endsWith(`Additional focus: ${focus}`));
          else assert.ok(!prompt.includes("Additional focus:"));
          const probe = await runtime.session.agent.streamFunction(faux.getModel(), context, {
            ...options,
            reasoning: "medium",
            signal: unrelated.signal
          });
          assert.equal((await probe.result()).stopReason, "stop");

          if (name === "unrelated summary" && !retained) {
            assert.ok(options.signal);
            retained = {
              stream: runtime.session.agent.streamFunction,
              context,
              signal: options.signal
            };
          }

          if (name === "retry" && summaryRequests === 1)
            return fauxAssistantMessage("", { stopReason: "error", errorMessage: "terminated" });

          return fauxAssistantMessage("MANUAL_CHECKPOINT");
        })
      );

      const fixture = (pi: ExtensionAPI) => {
        pi.registerProvider({
          ...faux.provider,
          auth: {
            apiKey: {
              name: "Stored",
              resolve: async () => ({
                auth: { apiKey: "stored-key", headers: { "X-Auth-Fixture": "resolved" } },
                env: { COMPACTION_AUTH_FIXTURE: "resolved" }
              })
            }
          }
        });
        pi.on("before_provider_headers", (event) => {
          event.headers["X-Manual-Fixture"] = "applied";
        });
        pi.on("session_before_compact", async (event) => {
          assert.equal(event.reason, expected.reason);
          assert.equal(event.willRetry, expected.reason === "overflow");
          assert.equal(event.customInstructions, expected.focus);

          if (!reloaded && name === "unrelated summary") {
            assert.ok(runtime);
            const summarize: unknown = Reflect.get(runtime.session, "_runDefaultCompaction");
            assert.ok(typeof summarize === "function");
            const leaf = runtime.session.sessionManager.getLeafId();
            await Reflect.apply(summarize, runtime.session, [
              event.preparation,
              faux.getModel(),
              instructions,
              unrelatedSummary.signal,
              event.reason
            ]);
            assert.equal(runtime.session.sessionManager.getLeafId(), leaf);
          }
        });
      };

      runtime = await sdkRuntime({
        cwd,
        agentDir,
        factories: [smartCompact, fixture],
        settings: {
          compaction: { enabled: false, reserveTokens: 512, keepRecentTokens: 256 },
          retry: { enabled: name === "retry", maxRetries: 1, baseDelayMs: 1 }
        },
        model: faux.getModel(),
        thinkingLevel: "high"
      });
      await runtime.session.bindExtensions({
        mode: "print",
        onError: (event) => errors.push(event)
      });
      const session = runtime.session;
      const stream = session.agent.streamFunction;
      const preResolved: string[] = [];
      const runtimeStream = session.modelRuntime.streamSimple.bind(session.modelRuntime);
      vi.spyOn(session.modelRuntime, "streamSimple").mockImplementation(
        (model, context, options) => {
          if (options?.signal !== unrelated.signal)
            for (const key of ["apiKey", "headers", "env"] as const)
              if (options?.[key] !== undefined) preResolved.push(`${expected.reason} ${key}`);

          return runtimeStream(model, context, options);
        }
      );
      let expectedAppend: unknown = Reflect.get(session.sessionManager, "appendCompaction");

      const seed = () => seedHistory(session.sessionManager, "OLD_MANUAL_PAYLOAD ");

      const checkSaved = (selection: SummarySelection, trigger: string) => {
        const branch = session.sessionManager.getBranch();
        assert.partialDeepStrictEqual(branch.at(-2), {
          type: "custom",
          customType: summaryModelEntryType,
          data: {
            model: `manual-fixture/${selection.model}`,
            thinkingLevel: selection.thinkingLevel,
            trigger
          }
        });
        assert.partialDeepStrictEqual(branch.at(-1), {
          type: "compaction",
          summary: "MANUAL_CHECKPOINT"
        });
      };

      seed();
      const before = session.sessionManager.getLeafId();

      const lateAbort = name === "late abort with retained append";

      if (lateAbort) {
        const summarize: unknown = Reflect.get(session, "_runDefaultCompaction");
        assert.ok(typeof summarize === "function");
        Reflect.set(session, "_runDefaultCompaction", async (...args: unknown[]) => {
          const result: unknown = await Reflect.apply(summarize, session, args);

          const append = session.sessionManager.appendCompaction.bind(session.sessionManager);
          const replacement = (...saved: Parameters<SessionManager["appendCompaction"]>) =>
            append(...saved);
          Reflect.set(session.sessionManager, "appendCompaction", replacement);
          expectedAppend = replacement;

          session.abortCompaction();

          return result;
        });
      }

      if (error) {
        await assert.rejects(session.compact(instructions), error);
        if (lateAbort) Reflect.deleteProperty(session, "_runDefaultCompaction");
        assert.equal(session.sessionManager.getLeafId(), before);
      } else {
        assert.equal((await session.compact(instructions)).summary, "MANUAL_CHECKPOINT");
        checkSaved(manual, "manual");
      }

      assert.equal(summaryRequests, summaries);

      const checkRestored = () => {
        assert.equal(Reflect.get(session.sessionManager, "appendCompaction"), expectedAppend);
        assert.equal(session.agent.streamFunction, stream);
        assert.equal(session.isCompacting, false);
        assert.equal(session.isIdle, true);
      };

      checkRestored();

      if (retained) {
        const late = await retained.stream(faux.getModel(), retained.context, {
          signal: retained.signal,
          reasoning: "medium"
        });
        assert.equal((await late.result()).stopReason, "stop");
      }

      const checkAutomatic = async (selection: SummarySelection, focus: string | undefined) => {
        const runAutomatic: unknown = Reflect.get(session, "_runAutoCompaction");
        assert.ok(typeof runAutomatic === "function");
        const ends: Extract<AgentSessionEvent, { type: "compaction_end" }>[] = [];
        const unsubscribe = session.subscribe((event) => {
          if (event.type === "compaction_end") ends.push(event);
        });

        try {
          for (const reason of ["threshold", "overflow"] as const) {
            expected = { selection, focus, reason };
            seed();
            const requestsBefore = summaryRequests;
            const willRetry = reason === "overflow";
            ends.length = 0;
            assert.equal(
              await Reflect.apply(runAutomatic, session, [reason, reason === "overflow"]),
              willRetry
            );
            assert.equal(ends.length, 1);
            const [end] = ends;
            assert.ok(end);
            assert.partialDeepStrictEqual(end, { reason, aborted: false, willRetry });
            assert.equal(end.errorMessage, undefined);
            assert.equal(end.result?.summary, "MANUAL_CHECKPOINT");
            checkSaved(selection, reason);
            assert.equal(summaryRequests, requestsBefore + 1);
            checkRestored();
          }
        } finally {
          unsubscribe();
        }
      };

      await checkAutomatic(automatic, focusFile && fileFocus);

      reloaded = true;
      await writeFile(settingsPath, "{}");
      await session.reload();
      expected = { selection: nativeSummary, focus: instructions, reason: "manual" };
      seed();
      await session.compact(instructions);
      await checkAutomatic(nativeSummary, undefined);
      assert.equal(summaryRequests, summaries + 2 + 3);
      assert.equal(unrelatedRequests, summaryRequests);
      assert.equal(unrelatedSummaries, name === "unrelated summary" ? 3 : 0);
      assert.equal(lateRequests, name === "unrelated summary" ? 1 : 0);
      const branch = session.sessionManager.getBranch();
      assert.equal(
        branch.filter(
          (entry) => entry.type === "custom" && entry.customType === summaryModelEntryType
        ).length,
        branch.filter((entry) => entry.type === "compaction" && !entry.fromHook).length
      );
      assert.equal(session.model?.id, "main");
      assert.equal(session.thinkingLevel, "high");
      assert.ok(
        !session.sessionManager.getBranch().some((entry) => entry.type === "custom_message")
      );
      assert.deepEqual(preResolved, []);
      assert.deepEqual(errors, []);
    } finally {
      try {
        await runtime?.dispose();
      } finally {
        vi.restoreAllMocks();
      }
    }

    assert.equal(Reflect.get(AgentSession.prototype, "_runDefaultCompaction"), originalSummary);
  }
);
