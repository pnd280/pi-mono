import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";

import {
  contentText,
  fauxToolCall,
  getCurrentTools,
  getCurrentSystemPrompt,
  type JsonObject,
  type ProviderStreams,
  type SimpleStreamOptions
} from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  createFixtureProvider,
  createFixtureStream,
  type FixtureStreamContext
} from "@pi-mono/libs/validation/provider";

export const FIXTURE_PROVIDER = "subagents-fixture";

export const FIXTURE_MODEL = `${FIXTURE_PROVIDER}/scripted`;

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
  | { tool: "job"; description: string; command: string; hold_run?: boolean };

const JOB_COMMANDS = new Map<string, string>([
  ["marker", ": > job-ran"],
  ["barrier", "while [ ! -e job-release ]; do sleep 0.05; done; printf 'Fixture job output'"],
  [
    "retention",
    `node -e 'const run = async () => { for (let n = 1; n <= 64; n++) { const chunk = (("Fixture retention chunk " + n).padEnd(63, ".") + "\\n").repeat(16384); if (!process.stdout.write(chunk)) await new Promise((resolve) => process.stdout.once("drain", resolve)); } if (!process.stdout.write("Fixture retention complete\\n")) await new Promise((resolve) => process.stdout.once("drain", resolve)); }; run();'`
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
  const nested = new Map([
    ["background-late", "finite-late"],
    ["background-isolated", "finite-late"],
    ["background-input", "input-hold"],
    ["background-owner", "background-input"]
  ]).get(scenario);
  if (nested) return [{ description: `Fixture ${scenario}`, prompt: nested, background: true }];
  const child = new Map([
    ["delegate-stubborn", "ignore-abort"],
    ["delegate-remember", "remember"],
    ["delegate-trust", "report-trust"]
  ]).get(scenario);
  if (child) return [{ description: `Fixture ${child} task`, prompt: child }];
}

function planCall(call: Call, id: string) {
  const { tool, ...args } = call;
  const arguments_: JsonObject = { ...args };

  return fauxToolCall(tool ?? "subagent", arguments_, { id });
}

async function holdChildReply(scenario: string, signal: AbortSignal | undefined): Promise<void> {
  if (!["finite-late", "input-hold"].includes(scenario)) return;

  while (!existsSync(join(process.cwd(), "run-release")))
    await setTimeout(25, undefined, { signal });
}

function emitToolCall(
  { message, events }: FixtureStreamContext,
  call: ReturnType<typeof fauxToolCall>
): "toolUse" {
  const contentIndex = message.content.length;
  message.content.push(call);
  events.push({ type: "toolcall_start", contentIndex, partial: message });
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

const REPLIES = new Map<string, (context: StreamContext) => string>([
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

function plainResponse(scenario: string, context: StreamContext): string {
  const reply = REPLIES.get(scenario);
  if (reply) return reply(context);

  return ["reply", "finite-late"].includes(scenario)
    ? "Fixture reply"
    : "Choose a subagents fixture scenario.";
}

function createStream(idleWake: () => boolean): ProviderStreams["streamSimple"] {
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
              planCall(args, `fixture-subagent-${userIndex}-${results.length}-${index}`)
            );

          return "toolUse";
        }

        await holdChildReply(scenario, signal);

        if (scenario === "ignore-abort") {
          if (!results.length)
            return emitToolCall(
              stream,
              fauxToolCall(
                "bash",
                { command: "printf completed > interrupted-effect; sleep 600" },
                { id: "fixture-sleep" }
              )
            );

          for (;;) await setTimeout(60_000);
        }

        text(plainResponse(scenario, context));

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
  let idleWake = false;
  pi.on("before_agent_start", async (event, ctx) => {
    idleWake = event.messageType === "custom";
    const prompt = event.messageType === "user" ? event.prompt : undefined;
    ignoreShutdown = prompt === "ignore-abort";

    if (prompt === "control-text")
      await ctx.ui.select(`Control dialog ${CONTROL_TEXT}`, [
        `Control option ${CONTROL_TEXT}`,
        "Plain"
      ]);

    return { systemPrompt: `${event.systemPrompt}\nSUBAGENTS_PREPARED_CONTEXT` };
  });
  pi.on("session_shutdown", async () => {
    if (ignoreShutdown) await writeFile(join(process.cwd(), "shutdown-ready"), "ready");

    while (ignoreShutdown) await setTimeout(60_000);
  });
  const stream = createStream(() => idleWake);
  pi.registerProvider(
    createFixtureProvider({
      id: FIXTURE_PROVIDER,
      stream,
      models: [{ id: "scripted", name: "Offline subagents fixture" }]
    })
  );
}
