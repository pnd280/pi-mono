import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { SessionManager } from "@earendil-works/pi-coding-agent";
import {
  createPiLaunch,
  createValidationWorkspace,
  STEP_TIMEOUT_MS
} from "@pi-mono/libs/validation/pi-process";
import { it } from "vite-plus/test";
import { z } from "zod";

import type { CompactSettings } from "../src/config.ts";
import { compactionResultType } from "../src/outcome.ts";
import { summaryModelEntryType } from "../src/summary-model-entry.ts";

type SummaryRule = Omit<NonNullable<CompactSettings["rules"]>[number], "match">;

const conversationMatch = "^native-compaction-fixture/scripted$";

const traceSchema = z.object({
  type: z.string(),
  provider: z.string().optional(),
  model: z.string().optional(),
  reasoning: z.string().optional(),
  apiKey: z.string().optional(),
  headers: z.record(z.string(), z.string()).optional(),
  authEnv: z.string().optional(),
  baseUrl: z.string().optional(),
  requestPolicy: z
    .object({
      timeoutMs: z.number().optional(),
      websocketConnectTimeoutMs: z.number().optional(),
      maxRetries: z.number().optional(),
      maxRetryDelayMs: z.number().optional()
    })
    .optional(),
  sessionModel: z.string().optional(),
  sessionThinking: z.string().optional(),
  patchRestored: z.boolean().optional(),
  aborted: z.boolean().optional(),
  reason: z.string().optional(),
  customInstructions: z.string().optional(),
  summaryKind: z.enum(["history", "prefix"]).optional(),
  additionalFocusCount: z.number().optional(),
  focus: z.string().optional(),
  instructionPatchRestored: z.boolean().optional(),
  request: z.number().optional(),
  hasCheckpoint: z.boolean().optional(),
  hasOldPayload: z.boolean().optional(),
  userMessages: z.array(z.string()).optional(),
  messages: z
    .array(z.looseObject({ role: z.string(), toolCallId: z.string().optional() }))
    .optional(),
  toolResults: z.array(z.string()).optional()
});

type Trace = z.infer<typeof traceSchema>[];

async function runPi(directory: string, scenario: string, args: string[]) {
  const tracePath = join(directory, "trace.jsonl");
  const launch = await createPiLaunch({
    directory,
    env: { PI_NATIVE_COMPACTION_TRACE: tracePath, PI_NATIVE_COMPACTION_CASE: scenario },
    args: [
      "--no-extensions",
      "--no-skills",
      "--no-themes",
      "--no-prompt-templates",
      "--no-context-files",
      "-e",
      fileURLToPath(new URL("../index.ts", import.meta.url)),
      "-e",
      fileURLToPath(new URL("./provider.ts", import.meta.url)),
      "--provider",
      "native-compaction-fixture",
      "--model",
      "scripted",
      "--print",
      ...args
    ]
  });
  const child = promisify(execFile)(launch.command, launch.args, {
    ...launch.options,
    timeout: STEP_TIMEOUT_MS,
    maxBuffer: 2 * 1024 * 1024
  });
  child.child.stdin?.end();
  const { stdout, stderr } = await child;
  assert.equal(
    stderr,
    scenario === "auth-failure"
      ? "Warning: models.json error: Availability refresh: API key auth failed for provider summary-compaction-fixture: Offline summary authentication failed\n"
      : ""
  );
  const trace: Trace = (await readFile(tracePath, "utf8"))
    .trim()
    .split("\n")
    .map((line) => traceSchema.parse(JSON.parse(line)));

  return { stdout, trace };
}

function checkCompactionLifecycle(trace: Trace) {
  const shutdown = trace.filter((event) => event.type === "hook:shutdown");
  assert.equal(shutdown.length, 1);
  assert.equal(shutdown[0]?.patchRestored, true);

  for (const entry of trace.filter((event) =>
    ["provider:main", "hook:settled", "hook:shutdown", "wait:idle"].includes(event.type)
  )) {
    assert.equal(entry.instructionPatchRestored, true);
  }
}

const requestedInstructions = "Preserve NATIVE_FOCUS_MARKER and the remaining tests.";

function checkInstructionPrompts(trace: Trace, scenario: string) {
  for (const entry of trace.filter((item) => item.type === "provider:summary")) {
    assert.equal(entry.focus, requestedInstructions);
    assert.equal(entry.additionalFocusCount, 1);
  }

  assert.equal(
    trace.filter((entry) => entry.type === "public:summarization_retry_attempt_start").length,
    0
  );
  if (scenario !== "instructions-history") return;
  assert.deepEqual(
    trace.filter((entry) => entry.type === "provider:summary").map((entry) => entry.summaryKind),
    ["history", "prefix"]
  );
}

function checkOutput(stdout: string) {
  const types = stdout
    .trim()
    .split("\n")
    .map((line) => z.object({ type: z.string() }).parse(JSON.parse(line)).type);
  assert.equal(types.filter((type) => type === "compaction_end").length, 1);
}

function expectedOutcomeStatus(scenario: string) {
  if (scenario === "auth-failure") return "failed";
  if (["abort", "escape"].includes(scenario)) return "cancelled";

  return undefined;
}

function checkFailure(trace: Trace, scenario: string) {
  if (!["auth-failure", "escape"].includes(scenario)) return;
  const failed = trace.filter((event) => event.type === "hook:failed");
  assert.equal(failed.length, 1);
  assert.equal(failed[0]?.aborted, scenario === "escape");
  const [before = [], after = []] = [2, 3].map(
    (request) =>
      trace.find((event) => event.type === "provider:main" && event.request === request)?.messages
  );
  assert.deepEqual(after.slice(0, before.length), before);
  assert.deepEqual(
    after
      .slice(before.length)
      .map(({ role, toolCallId, content }) =>
        role === "toolResult" ? { role, toolCallId, content } : { role }
      ),
    [
      { role: "assistant" },
      {
        role: "toolResult",
        toolCallId: "call-2-0",
        content: [{ type: "text", text: "Compaction requested." }]
      },
      {
        role: "toolResult",
        toolCallId: "call-2-1",
        content: [{ type: "text", text: "Recent work completed." }]
      },
      { role: "user" }
    ]
  );
}

function checkOutcome(manager: SessionManager, trace: Trace, scenario: string) {
  const outcomes = manager
    .getBranch()
    .filter((entry) => entry.type === "custom_message")
    .filter((entry) => entry.customType === compactionResultType);
  const status = expectedOutcomeStatus(scenario);
  assert.equal(outcomes.length, status === undefined ? 0 : 1);
  const outcome = outcomes[0];

  if (outcome) assert.partialDeepStrictEqual(outcome.details, { status });

  assert.equal(
    manager.getBranch().filter((entry) => entry.type === "message" && entry.message.role === "user")
      .length,
    scenario === "instructions-history" ? 2 : 1
  );

  for (const request of trace.filter((event) => event.type === "provider:main")) {
    assert.deepEqual(
      request.userMessages?.filter((message) => message === outcome?.content),
      request.request === 3 && outcome ? [outcome.content] : []
    );
  }
}

function activeThinking(configured: boolean) {
  return configured ? "high" : "off";
}

function checkRequest(
  entry: Trace[number] | undefined,
  provider: string,
  model: string,
  reasoning: string | undefined,
  sessionThinking: string
) {
  assert.partialDeepStrictEqual(entry, {
    provider,
    model,
    apiKey: provider,
    authEnv: provider,
    baseUrl: `http://${provider}.invalid`,
    sessionModel: "scripted",
    sessionThinking
  });
  assert.deepEqual(entry?.headers, { "X-Fixture-Provider": provider, "X-Fixture-Hook": "applied" });
  assert.equal(entry.reasoning, reasoning);
}

function checkModelRouting(trace: Trace, config: SummaryRule | undefined) {
  const nativeThinking = activeThinking(config !== undefined);
  const expectedThinking = config?.thinkingLevel ?? nativeThinking;
  const thinking = (level: string) => (level === "off" ? undefined : level);

  for (const entry of trace.filter((event) => event.type === "provider:summary")) {
    assert.deepEqual(entry.requestPolicy, {
      timeoutMs: 4321,
      websocketConnectTimeoutMs: 2345,
      maxRetries: 2,
      maxRetryDelayMs: 3456
    });
    checkRequest(
      entry,
      config?.model ? "summary-compaction-fixture" : "native-compaction-fixture",
      config?.model ? "nested/summary" : "scripted",
      thinking(expectedThinking),
      nativeThinking
    );
  }

  for (const entry of trace.filter((event) => event.type === "provider:main"))
    checkRequest(
      entry,
      "native-compaction-fixture",
      "scripted",
      thinking(nativeThinking),
      nativeThinking
    );

  for (const provider of ["native-compaction-fixture", "summary-compaction-fixture"])
    assert.equal(
      trace.filter((event) => event.type === "hook:headers" && event.provider === provider).length,
      trace.filter(
        (event) =>
          ["provider:main", "provider:summary"].includes(event.type) && event.provider === provider
      ).length
    );

  return expectedThinking;
}

function checkSummaryModelEntries(
  manager: SessionManager,
  config: SummaryRule | undefined,
  thinkingLevel: string,
  trigger: string
) {
  const expected = [
    "pi-smart-compact.model",
    { model: config?.model ?? "native-compaction-fixture/scripted", thinkingLevel, trigger }
  ];
  const branch = manager.getBranch();
  const preceding = branch.flatMap((entry, index) =>
    entry.type === "compaction" && !entry.fromHook ? [branch[index - 1]] : []
  );
  assert.deepEqual(
    preceding.map((entry) => (entry?.type === "custom" ? [entry.customType, entry.data] : entry)),
    preceding.map(() => expected)
  );
  assert.equal(
    branch.filter((entry) => entry.type === "custom" && entry.customType === summaryModelEntryType)
      .length,
    preceding.length
  );
}

const summaryModel = "summary-compaction-fixture/nested/summary";

const configured = { model: summaryModel };
const toolCases: {
  scenario: string;
  summaries: number;
  compactions?: number;
  config?: SummaryRule;
}[] = [
  {
    scenario: "instructions-history",
    summaries: 2,
    compactions: 1,
    config: { ...configured, thinkingLevel: "low" }
  },
  { scenario: "auth-failure", summaries: 0, config: configured },
  { scenario: "escape", summaries: 1, config: configured },
  { scenario: "abort", summaries: 1 }
];

it.concurrent.for(toolCases)(
  "native compaction: $scenario ($config)",
  async ({ scenario, summaries, compactions = 0, config }, { onTestFinished }) => {
    const directory = await createValidationWorkspace("pi-native-compaction-");
    onTestFinished(() => rm(directory, { recursive: true, force: true }));

    const sessionPath = join(directory, "session.jsonl");
    await writeFile(
      join(directory, "agent", "settings.json"),
      JSON.stringify({
        "ext.pi-smart-compact": config && { rules: [{ match: conversationMatch, ...config }] },
        compaction: { enabled: false, reserveTokens: 512, keepRecentTokens: 256 },
        httpIdleTimeoutMs: 4321,
        websocketConnectTimeoutMs: 2345,
        retry: {
          enabled: false,
          maxRetries: 1,
          baseDelayMs: 1,
          provider: {
            maxRetries: 2,
            maxRetryDelayMs: 3456
          }
        }
      })
    );
    const { stdout, trace } = await runPi(directory, scenario, [
      "--tools",
      "compact,fixture_work",
      "--thinking",
      activeThinking(config !== undefined),
      "--session",
      sessionPath,
      "--mode",
      "json",
      "Do the fixture work, compact using the tool, and finish the task."
    ]);

    checkOutput(stdout);

    const ofType = (type: string) => trace.filter((event) => event.type === type);
    checkCompactionLifecycle(trace);
    assert.equal(ofType("provider:summary").length, summaries);
    assert.equal(ofType("hook:success").length, compactions);
    assert.equal(ofType("hook:before").length, 1);
    const before = ofType("hook:before")[0];
    assert.equal(before?.customInstructions, requestedInstructions);
    assert.deepEqual(before.toolResults?.sort(), ["compact", "fixture_work", "fixture_work"]);
    checkInstructionPrompts(trace, scenario);

    const manager = SessionManager.open(sessionPath);
    const thinkingLevel = checkModelRouting(trace, config);
    checkSummaryModelEntries(manager, config, thinkingLevel, "tool");
    const savedCompactions = manager.getBranch().filter((entry) => entry.type === "compaction");
    assert.equal(savedCompactions.length, compactions);
    checkOutcome(manager, trace, scenario);

    if (compactions) {
      const saved = savedCompactions[0];
      assert.ok(saved);
      assert.ok(saved.summary.includes("NATIVE_FIXTURE_CHECKPOINT"));
      assert.ok(saved.usage && saved.usage.totalTokens > 0);

      assert.partialDeepStrictEqual(ofType("provider:main").at(-1), {
        request: 3,
        hasCheckpoint: true,
        hasOldPayload: false
      });
    }

    if (scenario === "abort") {
      assert.equal(ofType("provider:main").length, 2);
      assert.equal(ofType("hook:failed")[0]?.aborted, true);
    } else {
      assert.equal(ofType("provider:main").length, 3);
    }

    checkFailure(trace, scenario);
  }
);
