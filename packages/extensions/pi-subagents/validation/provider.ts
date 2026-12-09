import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";

import {
  contentText,
  createProvider,
  fauxToolCall,
  getCurrentTools,
  getCurrentSystemPrompt,
  type JsonObject,
  type ProviderStreams,
  type SimpleStreamOptions
} from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { createFixtureStream, type FixtureStreamContext } from "@pi-mono/libs/validation/provider";

export const FIXTURE_PROVIDER = "subagents-fixture";

export const FIXTURE_MODEL = `${FIXTURE_PROVIDER}/scripted`;

const IDLE_RELEASE = "idle-release";

export const CONTROL_TEXT = "\u001b[2J\u001b]0;unsafe title\u0007\u009b2J";

type Call =
  | {
      tool?: undefined;
      description: string;
      prompt: string;
      task_id?: string;
      model?: string;
      launch_args?: string[];
      template?: string;
      background?: boolean;
      delivery?: "follow_up";
    }
  | { tool: "job"; description: string; command: string; hold_run?: boolean }
  | { tool: "subagent_abort"; task_id: string };

const JOB_COMMANDS = new Map<string, string>([
  ["marker", ": > job-ran"],
  ["barrier", "while [ ! -e job-release ]; do sleep 0.05; done; printf 'Fixture job output'"],
  [
    "stream",
    `i=0; while [ ! -e job-release ]; do i=$((i + 1)); printf 'Fixture job line %s\\n' "$i"; sleep 0.2; done`
  ],
  [
    "retention",
    `node -e 'let n = 0; const timer = setInterval(() => { n++; const line = ("Fixture retention chunk " + n).padEnd(63, ".") + "\\n"; process.stdout.write(line.repeat(16384)); process.stdout.write("Fixture retention checkpoint " + n + "\\n"); if (n === 64) clearInterval(timer); }, 100);'; while [ ! -e job-release ]; do sleep 0.05; done; printf 'Fixture retention complete\\n'`
  ],
  ["shell", `printf '%s %s' "$FIXTURE_JOB_SHELL" "$FIXTURE_JOB_PREFIX"`]
]);

function jobPlan(scenario: string): Call[] | undefined {
  const heldKind = /^held-job-(\w+)$/.exec(scenario)?.[1];
  const kind = heldKind ?? /^job-(\w+)$/.exec(scenario)?.[1];
  const command = kind ? JOB_COMMANDS.get(kind) : undefined;

  if (!command) return undefined;

  return [
    {
      tool: "job",
      description: `Fixture ${kind} job`,
      command,
      ...(heldKind ? { hold_run: true } : {})
    }
  ];
}

const RESUMES = new Map<string, { description: string; prompt: string }>([
  ["history-id", { description: "Resumed history", prompt: "history-context" }],
  ["stubborn-id", { description: "Resume stubborn", prompt: "ignore-abort" }],
  ["argv-id", { description: "Resume argv task", prompt: "report-argv" }],
  ["resume-id", { description: "Recall earlier context", prompt: "recall" }]
]);

function resumePlan(scenario: string): Call[] | undefined {
  const [, name = "", task_id = ""] = /^(\S+) ([0-9a-f-]{36})$/.exec(scenario) ?? [];
  const resume = RESUMES.get(name);

  return resume && [{ ...resume, task_id }];
}

function continuationPlan(scenario: string): Call[] | undefined {
  const abort = /^abort-id ([0-9a-f-]{36})$/.exec(scenario)?.[1];
  if (abort) return [{ tool: "subagent_abort", task_id: abort }];
  const update = /^update-id ([0-9a-f-]{36})$/.exec(scenario)?.[1];
  if (update)
    return [
      {
        description: "Update existing task",
        task_id: update,
        prompt: "input-payload",
        delivery: "follow_up"
      }
    ];
  const owner = /^owner-resume ([0-9a-f-]{36}) ([0-9a-f-]{36})$/.exec(scenario);

  return owner?.[1] && owner[2]
    ? [{ description: "Resume through owner", task_id: owner[1], prompt: `update-id ${owner[2]}` }]
    : undefined;
}

export const LAUNCH_FLAG = "fixture-launch";

const owned = (flag: string, owner: string) =>
  `launch_args cannot contain ${flag}: use the ${owner} parameter`;

export const REJECTED_CALLS: readonly (readonly [{ arg?: string; model?: string }, string])[] = [
  [{ arg: "--model" }, owned("--model", "model")],
  [{ arg: "--provider" }, owned("--provider", "model")],
  [{ arg: "--thinking" }, owned("--thinking", "thinking")],
  [{ arg: "--session" }, owned("--session", "task_id")],
  [{ arg: "--session-id" }, owned("--session-id", "task_id")],
  [{ arg: "--no-session" }, owned("--no-session", "task_id")],
  [{ arg: "--fork" }, owned("--fork", "task_id")],
  [{ arg: "-c" }, owned("-c", "task_id")],
  [{ arg: "--continue" }, owned("--continue", "task_id")],
  [{ arg: "-r" }, owned("-r", "task_id")],
  [{ arg: "--resume" }, owned("--resume", "task_id")],
  [{ arg: "--session-id=fixture" }, owned("--session-id", "task_id")],
  [
    { arg: "--" },
    "launch_args cannot contain --: it ends Pi's options, and children take the supervisor's project trust"
  ],
  [{ arg: "--agent-dir" }, "launch_args cannot contain --agent-dir without a directory"],
  [
    { arg: "--append-system-prompt" },
    "launch_args cannot end with --append-system-prompt: give it a value"
  ],
  [
    { model: "--agent-dir" },
    "model cannot be --agent-dir: Pi would read it and the next argument as an agent directory"
  ]
];

function launchArgsPlan(scenario: string): Call[] | undefined {
  const launchArgs = [`--${LAUNCH_FLAG}`, "marker"];
  if (scenario === "delegate-launch-args")
    return [{ description: "Fixture argv task", prompt: "report-argv", launch_args: launchArgs }];
  if (scenario === "delegate-rejected")
    return REJECTED_CALLS.map(([{ arg, model }]) => ({
      description: "Fixture rejected call",
      prompt: "report-argv",
      launch_args: arg === undefined ? launchArgs : [...launchArgs, arg],
      ...(model === undefined ? {} : { model })
    }));
}

export const ORIGIN_TEMPLATES = ["origin", "system-prompt", "append-system-prompt"] as const;

function templatePlan(scenario: string): Call[] | undefined {
  if (scenario === "delegate-project-template")
    return [{ description: "Project template", prompt: "reply", template: "project" }];
  if (scenario === "delegate-origins")
    return ORIGIN_TEMPLATES.map((template) => ({
      description: `Template ${template}`,
      prompt: "report-origins",
      template
    }));
}

function supervisorPlan(scenario: string): Call[] | undefined {
  const continuation = [resumePlan, continuationPlan, launchArgsPlan, templatePlan, jobPlan].reduce<
    Call[] | undefined
  >((plan, next) => plan ?? next(scenario), undefined);
  if (continuation) return continuation;
  if (scenario === "activity-pair")
    return [
      { description: "Read activity task", prompt: "activity-read" },
      { description: "Write activity task", prompt: "activity-write" }
    ];
  const nested = new Map([
    ["background-idle", "finite-idle"],
    ["background-late", "finite-late"],
    ["background-isolated", "finite-late"],
    ["background-slow", "slow"],
    ["background-input", "input-hold"],
    ["background-owner", "background-input"],
    ["nested-background", "background-idle"],
    ["nested-slow", "background-slow"]
  ]).get(scenario);
  if (nested)
    return [
      {
        description: `Fixture ${scenario}`,
        prompt: nested,
        background: scenario.startsWith("background-")
      }
    ];
  const child = new Map([
    ["delegate-reply", "reply"],
    ["delegate-error", "error"],
    ["delegate-slow", "slow"],
    ["delegate-stubborn", "ignore-abort"],
    ["delegate-remember", "remember"],
    ["delegate-dialog", "dialog"],
    ["delegate-trust", "report-trust"]
  ]).get(scenario);
  if (child) return [{ description: `Fixture ${child} task`, prompt: child }];
  if (scenario === "delegate-display")
    return [
      {
        description: "Review 界面 é 👩‍💻\u001b[31m unsafe label\u001b[0m",
        prompt: [
          "display",
          ...Array.from({ length: 11 }, (_, index) => `Prompt line ${index + 2}`)
        ].join("\n")
      }
    ];
  if (scenario === "capacity")
    return ["slow", "reply", "reply", "reply"].map((prompt, index) => ({
      description: `${["First", "Second", "Third", "Overflow"][index]} capacity task`,
      prompt
    }));
}

function planCall(call: Call, id: string) {
  const { tool, ...args } = call;
  const arguments_: JsonObject = { ...args };

  return fauxToolCall(tool ?? "subagent", arguments_, { id });
}

async function holdChildReply(scenario: string, signal: AbortSignal | undefined): Promise<void> {
  if (scenario === "finite-idle") await runRelease(signal, IDLE_RELEASE);
  if (["finite-late", "input-hold"].includes(scenario)) await runRelease(signal);
}

async function runRelease(signal: AbortSignal | undefined, file = "run-release"): Promise<void> {
  while (!existsSync(join(process.cwd(), file))) await setTimeout(25, undefined, { signal });
}

function emitToolCall(
  { message, events }: FixtureStreamContext,
  call: ReturnType<typeof fauxToolCall>,
  delta = false
): "toolUse" {
  const contentIndex = message.content.length;
  message.content.push(call);
  events.push({ type: "toolcall_start", contentIndex, partial: message });
  if (delta)
    events.push({
      type: "toolcall_delta",
      contentIndex,
      delta: JSON.stringify(call.arguments),
      partial: message
    });
  events.push({ type: "toolcall_end", contentIndex, toolCall: call, partial: message });

  return "toolUse";
}

type StreamContext = Parameters<ProviderStreams["stream"]>[1];

const userTexts = (context: StreamContext) =>
  context.messages.filter((item) => item.role === "user").map((item) => contentText(item.content));

const toolReport = (name: string) => (context: StreamContext) => {
  const tools = getCurrentTools(context.messages).map((tool) => tool.name);

  return `${name} tools: ${tools.includes(name)} ${tools.includes(`${name}_abort`)}`;
};

const REPLIES = new Map<string, (context: StreamContext, answer: boolean) => string>([
  ["remember", () => "Fixture seed recorded"],
  ["control-text", () => `Control reply ${CONTROL_TEXT}`],
  [
    "input-payload",
    (context) =>
      `Input occurrences: ${userTexts(context).filter((text) => text === "input-payload").length}; earlier context: ${userTexts(context).some((text) => text.endsWith("-hold"))}`
  ],
  ["history-context", (context) => JSON.stringify(userTexts(context))],
  [
    "recall",
    (context) =>
      userTexts(context).some((text) => text.trim() === "remember")
        ? "Remembered fixture seed"
        : "No earlier fixture seed"
  ],
  ["dialog", (_, answer) => (answer ? "Dialog accepted" : "Dialog declined")],
  [
    "report-trust",
    () =>
      JSON.stringify({
        approve: process.argv.includes("--approve"),
        no_approve: process.argv.includes("--no-approve")
      })
  ],
  ["report-argv", () => JSON.stringify(process.argv)],
  [
    "report-origins",
    (context) =>
      `Origins: ${[...new Set(getCurrentSystemPrompt(context.messages).match(/ORIGIN_\w+/g))].sort().join(" ")}`
  ],
  [
    "report-docs",
    (context) =>
      getCurrentTools(context.messages).find((tool) => tool.name === "subagent")?.description ?? ""
  ],
  [
    "idle-wake",
    (context) =>
      `Idle continuation prepared: ${getCurrentSystemPrompt(context.messages).includes("SUBAGENTS_PREPARED_CONTEXT")}`
  ],
  ["report-subagent-tools", toolReport("subagent")],
  ["report-job-tools", toolReport("job")],
  ["report-context", (context) => userTexts(context).join("\n")]
]);

function plainResponse(scenario: string, context: StreamContext, answer: boolean): string {
  if (scenario.startsWith("display\n"))
    return "Wide 界面 e\u0301 👩‍💻\n\u001b[2J\u001b]0;unsafe title\u0007Literal child text";
  const reply = REPLIES.get(scenario);
  if (reply) return reply(context, answer);

  return ["reply", "finite", "finite-idle", "finite-late"].includes(scenario)
    ? "Fixture reply"
    : "Choose a subagents fixture scenario.";
}

function createStream(
  dialogAnswer: () => boolean,
  idleWake: () => boolean
): ProviderStreams["streamSimple"] {
  return (model, context, { signal }: SimpleStreamOptions = {}) => {
    let userIndex = context.messages.length - 1;

    while (userIndex >= 0) {
      const candidate = context.messages[userIndex];
      if (candidate?.role === "user" && !/<task|<job/.test(contentText(candidate.content))) break;
      userIndex--;
    }

    const user = context.messages[userIndex];
    const prompt = user?.role === "user" ? contentText(user.content).trim() : "";
    const scenario = idleWake() ? "idle-wake" : prompt;

    return createFixtureStream({
      model,
      signal: scenario === "ignore-abort" ? undefined : signal,
      async run(stream) {
        const { message, text } = stream;
        message.usage.input = 10;
        message.usage.output = 5;
        message.usage.totalTokens = 15;
        message.usage.cost.total = 0.001;
        const results = context.messages
          .slice(userIndex + 1)
          .filter((item) => item.role === "toolResult");
        const plan = supervisorPlan(scenario);

        if (plan) {
          if (results.length) {
            const completions = context.messages
              .slice(userIndex + 1)
              .filter(
                (item) =>
                  item.role === "user" &&
                  /<summary>Background (task|job) (completed|failed|cancelled):/.test(
                    contentText(item.content)
                  )
              );
            text(
              `Supervisor finished; background results ${completions.length}\n${results.map((item) => contentText(item.content)).join("\n")}\n${completions.map((item) => contentText(item.content)).join("\n")}`
            );

            return "stop";
          }

          for (const [index, args] of plan.entries())
            emitToolCall(
              stream,
              planCall(args, `fixture-subagent-${userIndex}-${results.length}-${index}`),
              true
            );

          return "toolUse";
        }

        if (scenario === "error") throw new Error("Fixture provider error");

        if (scenario === "activity-read" || scenario === "activity-write") {
          if (results.length) {
            await setTimeout(1200, undefined, { signal });
            text("Activity fixture finished");

            return "stop";
          }

          return emitToolCall(
            stream,
            scenario === "activity-read"
              ? fauxToolCall(
                  "read",
                  { path: ".pi-subagents-fixture" },
                  { id: "shared-activity-call" }
                )
              : fauxToolCall(
                  "write",
                  { path: "activity.txt", content: "Fixture activity\n" },
                  { id: "shared-activity-call" }
                )
          );
        }

        await holdChildReply(scenario, signal);

        if (scenario === "slow") {
          await setTimeout(60_000, undefined, { signal });
          text("Fixture slow reply");

          return "stop";
        }

        if (scenario === "ignore-abort") {
          if (!results.length)
            return emitToolCall(
              stream,
              fauxToolCall(
                "bash",
                { command: "printf completed > interrupted-effect; sleep 600" },
                { id: "fixture-sleep" }
              ),
              true
            );

          for (;;) await setTimeout(60_000);
        }

        text(plainResponse(scenario, context, dialogAnswer()));

        return "stop";
      }
    });
  };
}

export default function subagentsFixture(pi: ExtensionAPI): void {
  pi.registerFlag(LAUNCH_FLAG, { description: "A fixture launch argument", type: "string" });
  pi.registerCommand("fixture-tree", {
    description: "Select a fixture parent entry",
    handler: async (id, ctx) => {
      await ctx.navigateTree(id.trim(), { summarize: false });
    }
  });
  let ignoreShutdown = false;
  let answer = false;
  let idleWake = false;
  let idleRelease = false;
  pi.on("before_agent_start", async (event, ctx) => {
    idleWake = event.messageType === "custom";
    const prompt = event.messageType === "user" ? event.prompt : undefined;

    idleRelease = prompt === "background-idle";
    if (idleRelease) await rm(join(ctx.cwd, IDLE_RELEASE), { force: true });
    ignoreShutdown = prompt === "ignore-abort";

    if (prompt === "dialog")
      answer = await ctx.ui.confirm("Fixture question", "Continue this child task?", {
        timeout: STEP_TIMEOUT_MS
      });

    if (prompt === "control-text")
      await ctx.ui.select(`Control dialog ${CONTROL_TEXT}`, [
        `Control option ${CONTROL_TEXT}`,
        "Plain"
      ]);

    return { systemPrompt: `${event.systemPrompt}\nSUBAGENTS_PREPARED_CONTEXT` };
  });
  pi.on("turn_end", async (event, ctx) => {
    if (!idleRelease || event.message.role !== "assistant" || event.message.stopReason !== "stop")
      return;
    idleRelease = false;
    await writeFile(join(ctx.cwd, IDLE_RELEASE), "");
  });
  pi.on("session_shutdown", async () => {
    if (ignoreShutdown) await writeFile(join(process.cwd(), "shutdown-ready"), "ready");

    while (ignoreShutdown) await setTimeout(60_000);
  });
  const stream = createStream(
    () => answer,
    () => idleWake
  );
  pi.registerProvider(
    createProvider({
      id: FIXTURE_PROVIDER,
      auth: {
        apiKey: {
          name: "Offline fixture",
          resolve: async () => ({ auth: { apiKey: "offline-fixture" }, source: "fixture" })
        }
      },
      models: [
        {
          id: "scripted",
          name: "Offline subagents fixture",
          api: FIXTURE_PROVIDER,
          provider: FIXTURE_PROVIDER,
          baseUrl: "http://localhost.invalid",
          reasoning: false,
          input: ["text"],
          contextWindow: 200000,
          maxTokens: 4096,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
        }
      ],
      api: { stream, streamSimple: stream }
    })
  );
}
