import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  getCurrentTools,
  type AssistantMessage
} from "@earendil-works/pi-ai";
import {
  AgentSession,
  CONFIG_DIR_NAME,
  type ExtensionAPI,
  type ToolDefinition
} from "@earendil-works/pi-coding-agent";
import { createSdkSession, createSdkWorkspace } from "@pi-mono/libs/validation/sdk-session";
import { Type } from "typebox";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import smartCompact from "../index.ts";
import type { CompactSettings } from "../src/config.ts";
import { compactionResultType } from "../src/outcome.ts";
import { summaryModelEntryType } from "../src/summary-model-entry.ts";

const prototypeHooks = [
  "_compactBeforeNextAssistantResponse",
  "_runDefaultCompaction",
  "_runAutoCompaction",
  "compact"
] as const;
const originalPrototype = prototypeHooks.map((name): unknown =>
  Reflect.get(AgentSession.prototype, name)
);

type Request = {
  provider: string;
  summary: boolean;
  signal: AbortSignal | undefined;
  apiKey: string | undefined;
  credential: string | undefined;
  env: string | undefined;
  baseUrl: string;
  hook: string | undefined;
  reasoning: string | undefined;
  text: string;
};

type Stream = AgentSession["agent"]["streamFunction"];

type ToolContext = Parameters<ToolDefinition["execute"]>[4];

const credentials = (id: string) => ({
  apiKey: `${id}-key`,
  credential: id,
  env: id,
  baseUrl: `http://${id}.invalid`
});

function fixtureProvider(
  id: string,
  requests: Request[],
  respond: (
    request: Request,
    context: Parameters<Stream>[1]
  ) => AssistantMessage | Promise<AssistantMessage>,
  { rejectAuth = false, contextWindow }: { rejectAuth?: boolean; contextWindow?: number } = {}
) {
  const faux = fauxProvider({
    provider: id,
    models: [
      { id: "model", reasoning: true, ...(contextWindow === undefined ? {} : { contextWindow }) }
    ]
  });
  faux.setResponses(
    Array.from({ length: 8 }, () => (context, options, _state, model) => {
      const request: Request = {
        provider: model.provider,
        summary: getCurrentTools(context.messages).length === 0,
        signal: options?.signal,
        apiKey: options?.apiKey,
        credential: options?.headers?.["X-Fixture"] ?? undefined,
        env: options?.env?.FIXTURE_AUTH,
        baseUrl: model.baseUrl,
        hook: options?.headers?.["X-Hook"] ?? undefined,
        reasoning: options?.reasoning,
        text: JSON.stringify(context.messages)
      };
      requests.push(request);

      return respond(request, context);
    })
  );

  return {
    model: faux.getModel(),
    provider: {
      ...faux.provider,
      auth: {
        apiKey: {
          name: "Fixture",
          resolve: async () => {
            if (rejectAuth) throw new Error(`${id} authentication failed`);
            const { apiKey, credential, env, baseUrl } = credentials(id);

            return {
              auth: { apiKey, headers: { "X-Fixture": credential }, baseUrl },
              env: { FIXTURE_AUTH: env }
            };
          }
        }
      }
    }
  };
}

function conversation() {
  let requests = 0;

  return (request: Request) => {
    if (request.summary) return fauxAssistantMessage("CONVERSATION_SUMMARY");
    requests++;
    if (requests === 1)
      return fauxAssistantMessage([fauxToolCall("fixture_work", {})], { stopReason: "toolUse" });
    if (requests === 2)
      return fauxAssistantMessage(
        [
          fauxToolCall("compact", { instructions: "Keep FOCUS_MARKER." }),
          fauxToolCall("fixture_work", {})
        ],
        { stopReason: "toolUse" }
      );

    return fauxAssistantMessage("Finished");
  };
}

const checkpoint = () => fauxAssistantMessage("SUMMARY_CHECKPOINT");

const section = (config: CompactSettings | Record<string, unknown>) =>
  JSON.stringify({ "ext.pi-smart-compact": config });

const routeTo = (provider: string, thinkingLevel: "off" | "low" = "low") =>
  section({ rules: [{ match: "^main/", model: `${provider}/model`, thinkingLevel }] });

function seedHistory(session: AgentSession) {
  session.sessionManager.appendMessage({
    role: "user",
    content: "OLD_WORK ".repeat(3000),
    timestamp: Date.now()
  });
  session.sessionManager.appendMessage(fauxAssistantMessage("Finished work."));
  session.sessionManager.appendMessage({
    role: "user",
    content: "CURRENT_REQUEST ".repeat(100),
    timestamp: Date.now()
  });
}

function registerWorkTool(pi: ExtensionAPI, text: (ctx: ToolContext) => Promise<string>) {
  pi.registerTool({
    name: "fixture_work",
    label: "Fixture work",
    description: "Offline fixture",
    parameters: Type.Object({}),
    async execute(_id, _args, _signal, _update, ctx) {
      return { content: [{ type: "text", text: await text(ctx) }], details: undefined };
    }
  });
}

async function compactingSession({
  providers,
  global,
  project,
  trusted = true,
  onWork
}: {
  providers: ReturnType<typeof fixtureProvider>[];
  global?: string;
  project?: string;
  trusted?: boolean;
  onWork?: (ctx: ToolContext) => Promise<void>;
}) {
  let workCalls = 0;
  const workspace = await createSdkWorkspace("pi-smart-compact-sdk-");
  const { session, bind } = await createSdkSession(workspace, {
    extensions: [
      smartCompact,
      (pi) => {
        for (const { provider } of providers) pi.registerProvider(provider);
        pi.on("before_provider_headers", (event) => {
          event.headers["X-Hook"] = "applied";
        });
        registerWorkTool(pi, async (ctx) => {
          if (++workCalls === 1) return "OLD_WORK ".repeat(3000);
          await onWork?.(ctx);

          return "Recent work.";
        });
      }
    ],
    tools: "default"
  });
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
  if (global) await writeFile(join(workspace.agentDir, "settings.json"), global);

  if (project) {
    await mkdir(join(workspace.cwd, CONFIG_DIR_NAME), { recursive: true });
    await writeFile(join(workspace.cwd, CONFIG_DIR_NAME, "settings.json"), project);
  }

  session.settingsManager.setProjectTrusted(trusted);
  session.settingsManager.applyOverrides({
    compaction: { enabled: false, reserveTokens: 512, keepRecentTokens: 256 }
  });
  await session.modelRuntime.refresh({ allowNetwork: false });
  const [main] = providers;
  if (!main) throw new Error("A conversation provider is required.");
  await session.setModel(main.model);
  session.setThinkingLevel("high");
  await bind("print");
  const runner = session.extensionRunner;
  const hooks = {
    stream: session.agent.streamFunction,
    append: Reflect.get(session.sessionManager, "appendCompaction"),
    emit: Reflect.get(runner, "emit")
  };
  const entries = (type: string) =>
    session.sessionManager
      .getBranch()
      .filter(
        (entry) =>
          entry.type === type ||
          ((entry.type === "custom" || entry.type === "custom_message") &&
            entry.customType === type)
      );

  return {
    session,
    entries,
    expectHooksRestored() {
      expect(session.agent.streamFunction).toBe(hooks.stream);
      expect(Reflect.get(session.sessionManager, "appendCompaction")).toBe(hooks.append);
      expect(Reflect.get(runner, "emit")).toBe(hooks.emit);
      expect(Object.hasOwn(session, "_runDefaultCompaction")).toBe(false);
    },
    compactResults() {
      return session.sessionManager
        .getBranch()
        .flatMap((entry) =>
          entry.type === "message" &&
          entry.message.role === "toolResult" &&
          entry.message.toolName === "compact"
            ? [entry.message]
            : []
        );
    }
  };
}

it("routes a tool-requested summary through the trusted project rule with only that provider's credentials", async () => {
  const requests: Request[] = [];
  const other = new AbortController();
  let retained: { stream: Stream; context: Parameters<Stream>[1]; signal: AbortSignal } | undefined;
  const main = fixtureProvider("main", requests, conversation());
  const global = fixtureProvider("global", requests, checkpoint);
  const project = fixtureProvider("project", requests, async ({ signal }, context) => {
    if (!signal) throw new Error("Summary started without a session signal.");
    const stream = session.agent.streamFunction;
    retained = { stream, context, signal };
    const probe = await stream(main.model, context, {
      signal: other.signal,
      reasoning: "medium"
    });
    expect((await probe.result()).stopReason).toBe("stop");

    return checkpoint();
  });
  const nested: unknown[] = [];
  const fixture = await compactingSession({
    providers: [main, global, project],
    global: routeTo("global", "off"),
    project: routeTo("project"),
    async onWork(ctx) {
      nested.push(
        ctx.tools.some((tool) => tool.name === "compact"),
        (await ctx.executeTool("compact", {})).isError
      );
    }
  });
  const { session } = fixture;

  await session.prompt("Do the work, compact, and finish.");

  expect(nested).toEqual([false, true]);
  const summaries = requests.filter(({ summary, signal }) => summary && signal !== other.signal);
  expect(summaries).toEqual([
    expect.objectContaining({
      provider: "project",
      ...credentials("project"),
      hook: "applied",
      reasoning: "low"
    })
  ]);
  const mains = requests.filter(({ summary }) => !summary);
  expect(mains).toHaveLength(3);
  for (const request of mains) expect(request).toMatchObject(credentials("main"));
  expect(mains[2]?.text).toContain("SUMMARY_CHECKPOINT");
  expect(mains[2]?.text).not.toContain("OLD_WORK");
  expect(session.model?.id).toBe("model");
  expect(session.model?.provider).toBe("main");
  expect(session.thinkingLevel).toBe("high");
  expect(fixture.entries(summaryModelEntryType)).toEqual([
    expect.objectContaining({
      data: { model: "project/model", thinkingLevel: "low", trigger: "tool" }
    })
  ]);
  expect(fixture.entries("compaction")).toHaveLength(1);
  fixture.expectHooksRestored();

  if (!retained) throw new Error("The summary stream was not captured.");
  const late = await retained.stream(main.model, retained.context, {
    signal: retained.signal,
    reasoning: "medium"
  });
  expect((await late.result()).stopReason).toBe("stop");
  const unrelated = [requests.find(({ signal }) => signal === other.signal), requests.at(-1)];
  expect(unrelated).toMatchObject(
    [0, 1].map(() => ({ provider: "main", ...credentials("main"), reasoning: "medium" }))
  );

  await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
  expect(prototypeHooks.map((name): unknown => Reflect.get(AgentSession.prototype, name))).toEqual(
    originalPrototype
  );
});

it.each([
  { name: "authentication", rejectAuth: true, summaries: 0, status: "failed" },
  { name: "generation", fail: true, summaries: 1, status: "failed" },
  { name: "abort after generation", abort: true, summaries: 1, status: "cancelled" }
])(
  "preserves context without fallback when the summary $name fails",
  async ({ rejectAuth = false, fail = false, abort = false, summaries, status }) => {
    const requests: Request[] = [];
    const main = fixtureProvider("main", requests, conversation());
    const summary = fixtureProvider(
      "summary",
      requests,
      () => {
        if (fail) throw new Error("SUMMARY_GENERATION_FAILED");

        return checkpoint();
      },
      { rejectAuth }
    );
    const fixture = await compactingSession({
      providers: [main, summary],
      global: routeTo("summary")
    });
    const { session } = fixture;
    const streamSimple = session.modelRuntime.streamSimple.bind(session.modelRuntime);
    vi.spyOn(session.modelRuntime, "streamSimple").mockImplementation((model, context, options) => {
      const stream = streamSimple(model, context, options);
      if (!abort || model.provider !== "summary") return stream;
      const result = stream.result.bind(stream);

      stream.result = async () => {
        const message = await result();
        session.abortCompaction();

        return message;
      };

      return stream;
    });

    await session.prompt("Do the work, compact, and finish.");

    expect(requests.filter(({ provider }) => provider === "summary")).toHaveLength(summaries);
    const mains = requests.filter(({ provider }) => provider === "main");
    expect(mains.map(({ summary: isSummary }) => isSummary)).toEqual([false, false, false]);
    expect(mains[2]?.text).toContain("OLD_WORK");
    expect(mains[2]?.text).not.toContain("SUMMARY_CHECKPOINT");
    expect(fixture.entries("compaction")).toEqual([]);
    expect(fixture.entries(summaryModelEntryType)).toEqual([]);
    expect(fixture.entries(compactionResultType)).toMatchObject([{ details: { status } }]);
    fixture.expectHooksRestored();
  }
);

it("sends thinking-only summaries through the model runtime without pre-resolved credentials", async () => {
  const requests: Request[] = [];
  const main = fixtureProvider("main", requests, conversation());
  const fixture = await compactingSession({
    providers: [main],
    global: section({ rules: [{ match: "^main/", thinkingLevel: "low" }] })
  });
  const { session } = fixture;
  const preResolved: unknown[] = [];
  const streamSimple = session.modelRuntime.streamSimple.bind(session.modelRuntime);
  vi.spyOn(session.modelRuntime, "streamSimple").mockImplementation((model, context, options) => {
    if (getCurrentTools(context.messages).length === 0)
      preResolved.push(options?.apiKey, options?.headers, options?.env);

    return streamSimple(model, context, options);
  });

  await session.prompt("Do the work, compact, and finish.");

  expect(preResolved).toEqual([undefined, undefined, undefined]);
  expect(requests.filter(({ summary }) => summary)).toEqual([
    expect.objectContaining({ ...credentials("main"), reasoning: "low" })
  ]);
  expect(fixture.entries("compaction")).toHaveLength(1);
});

it.each([
  { scope: "an untrusted project", trusted: false, project: routeTo("project"), routed: "global" },
  { scope: "an invalid trusted section", trusted: true, project: section({ bogus: 1 }) }
])(
  "applies only valid global and trusted settings with $scope",
  async ({ trusted, project, routed }) => {
    const requests: Request[] = [];
    const providers = [
      fixtureProvider("main", requests, conversation()),
      fixtureProvider("global", requests, checkpoint),
      fixtureProvider("project", requests, checkpoint)
    ];
    const fixture = await compactingSession({
      providers,
      global: routeTo("global"),
      project,
      trusted
    });

    await fixture.session.prompt("Do the work, compact, and finish.");

    expect(requests.filter(({ summary }) => summary).map(({ provider }) => provider)).toEqual(
      routed ? [routed] : []
    );
    expect(fixture.entries("compaction")).toHaveLength(routed ? 1 : 0);
    const [result] = fixture.compactResults();
    expect(result?.isError).toBe(!routed);
    if (!routed)
      expect(result).toHaveProperty(
        "content.0.text",
        expect.stringContaining("compact is unavailable")
      );
  }
);

it("rejects manual compaction when the configured summary model is missing", async () => {
  const requests: Request[] = [];
  const fixture = await compactingSession({
    providers: [fixtureProvider("main", requests, checkpoint)],
    global: section({ rules: [{ match: "", model: "missing/model" }], applyToManual: true })
  });
  const { session } = fixture;
  seedHistory(session);
  const leaf = session.sessionManager.getLeafId();

  await expect(session.compact("Keep FOCUS_MARKER.")).rejects.toThrow(/model is unavailable/);

  expect(session.sessionManager.getLeafId()).toBe(leaf);
  expect(requests).toEqual([]);
  fixture.expectHooksRestored();
});

it.each(["manual", "threshold"] as const)(
  "keeps %s compaction on the conversation provider when the matching rule does not opt in",
  async (trigger) => {
    const requests: Request[] = [];
    const main = fixtureProvider(
      "main",
      requests,
      ({ summary }) => fauxAssistantMessage(summary ? "CONVERSATION_SUMMARY" : "Finished"),
      { contextWindow: 4096 }
    );
    const fixture = await compactingSession({
      providers: [main, fixtureProvider("summary", requests, checkpoint)],
      global: routeTo("summary")
    });
    const { session } = fixture;
    seedHistory(session);

    if (trigger === "manual") await session.compact("Keep FOCUS_MARKER.");
    else {
      session.settingsManager.applyOverrides({
        compaction: { enabled: true, reserveTokens: 512, keepRecentTokens: 256 }
      });
      await session.prompt("Continue.");
    }

    expect(requests.filter(({ provider }) => provider === "summary")).toEqual([]);
    expect(requests.filter(({ summary }) => summary)).toEqual([
      expect.objectContaining({ provider: "main", ...credentials("main") })
    ]);
    expect(fixture.entries("compaction")).toMatchObject([{ summary: "CONVERSATION_SUMMARY" }]);
    expect(fixture.entries(summaryModelEntryType)).toMatchObject([
      { data: { model: "main/model", thinkingLevel: "high", trigger } }
    ]);
    fixture.expectHooksRestored();
  }
);

it("keeps a compaction request pending in one session from being consumed by another", async () => {
  const otherRequests: Request[] = [];
  const other = await compactingSession({
    providers: [
      fixtureProvider("other", otherRequests, () =>
        otherRequests.length === 1
          ? fauxAssistantMessage([fauxToolCall("fixture_work", {})], { stopReason: "toolUse" })
          : fauxAssistantMessage("Done")
      )
    ]
  });
  const requests: Request[] = [];
  const fixture = await compactingSession({
    providers: [fixtureProvider("main", requests, conversation())],
    async onWork() {
      await other.session.prompt("Answer while the first session has a pending request.");
    }
  });

  await fixture.session.prompt("Do the work, compact, and finish.");

  expect(otherRequests.map(({ summary }) => summary)).toEqual([false, false]);
  expect(other.entries("compaction")).toEqual([]);
  expect(other.entries(compactionResultType)).toEqual([]);
  expect(fixture.entries("compaction")).toHaveLength(1);
});
