import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { setTimeout } from "node:timers/promises";

import {
  type AssistantMessage,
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
import {
  createFixtureStream,
  zeroUsage,
  type FixtureStreamContext
} from "@pi-mono/libs/validation/provider";
import { quotePosixShellArgument } from "@pi-mono/utils/shell";

import { processTaskId } from "../src/child/depth.ts";
import { RECORD_MAX_BYTES } from "../src/constants.ts";
import { send } from "../src/coordination/begin.ts";

export const FIXTURE_PROVIDER = "subagents-fixture";

export const FIXTURE_MODEL = `${FIXTURE_PROVIDER}/scripted`;

const REASONING_MODEL = `${FIXTURE_PROVIDER}/reasoning`;

let retried = false;

export const PENDING_RESULT_CHANNEL = "pi-subagents-fixture:pending-result";

let pendingResult = Promise.withResolvers<void>();

let lateEditorAnswer: Promise<void> = Promise.resolve();

export const HOLD_CHANNEL = "pi-subagents-fixture:hold";

export const RUN_HELD = "run-held";

const IDLE_RELEASE = "idle-release";

export const LATE_DIALOG_ANSWERS = { select: "late-select-answer", editor: "late-editor-answer" };

export const CONTROL_TEXT = "\u001b[2J\u001b]0;unsafe title\u0007\u009b2J";

export const PADDED_PROMPT_BYTES = 256 * 1024;

const FIXED_REPLIES = new Map([
  ["remember", "Fixture seed recorded"],
  ["padded", "Padded fixture reply"],
  ["control-text", `Control reply ${CONTROL_TEXT}`]
]);

const EDITOR_PREFILL = Array.from(
  { length: 2001 },
  (_, index) => `\tLine ${index}\u001b[31m red\u001b[0m`
).join("\r\n");

const STDERR_NOISE = `${"fixture stderr noise ".repeat(30)}\n`.repeat(30);

function writeStderr(text: string): Promise<void> {
  return new Promise((resolve) => process.stderr.write(text, () => resolve()));
}

type Call =
  | {
      tool?: "subagent_abort";
      description: string;
      prompt: string;
      task_id?: string;
      model?: string;
      thinking?: string;
      launch_args?: string[];
      template?: string;
      background?: boolean;
      delivery?: "steer" | "follow_up";
    }
  | { tool: "job"; description: string; command: string; timeout?: number; hold_run?: boolean }
  | { tool: "job_abort"; job_id: string }
  | { tool: "read"; path: string };

const GROUP_ZOMBIE_SCRIPT =
  "$g = getpgrp; setpgid(0, 0); $c = fork; if (!$c) { setpgid(0, $g); exit } " +
  "$SIG{TERM} = sub { waitpid($c, 0); exit }; open F, '>', 'zombie-pids.tmp'; " +
  "print F join(' ', $$, $c); close F; rename 'zombie-pids.tmp', 'zombie-pids'; sleep 600";

export const JOB_COMMANDS = new Map<string, { command: string; timeout?: number }>([
  ["fast", { command: "printf 'Fixture job output'" }],
  ["marker", { command: ": > job-ran" }],
  [
    "barrier",
    { command: "while [ ! -e job-release ]; do sleep 0.05; done; printf 'Fixture job output'" }
  ],
  [
    "waited",
    { command: "while [ ! -e run-held ]; do sleep 0.05; done; printf 'Fixture job output'" }
  ],
  ["group", { command: "sleep 600 & sleep 600 & cut -d ' ' -f 5 /proc/$$/stat > job-group; wait" }],
  [
    "stream",
    {
      command: `i=0; while [ ! -e job-release ]; do i=$((i + 1)); printf 'Fixture job line %s\\n' "$i"; sleep 0.2; done`
    }
  ],
  [
    "retention",
    {
      command: `node -e 'let n = 0; const timer = setInterval(() => { n++; const line = ("Fixture retention chunk " + n).padEnd(63, ".") + "\\n"; process.stdout.write(line.repeat(16384)); process.stdout.write("Fixture retention checkpoint " + n + "\\n"); if (n === 64) clearInterval(timer); }, 100);'; while [ ! -e job-release ]; do sleep 0.05; done; printf 'Fixture retention complete\\n'`
    }
  ],
  ["shell", { command: `printf '%s %s' "$FIXTURE_JOB_SHELL" "$FIXTURE_JOB_PREFIX"` }],
  [
    "zombie",
    {
      command: `perl -MPOSIX -e ${quotePosixShellArgument(GROUP_ZOMBIE_SCRIPT)} >/dev/null 2>&1 & wait`
    }
  ],
  [
    "timeout",
    {
      command: `sh -c 'trap "" TERM; echo $$ > job-member; exec sleep 600' >/dev/null 2>&1 & while [ ! -s job-member ]; do sleep 0.01; done; echo $$ > job-group; wait`,
      timeout: 1
    }
  ],
  [
    "trapped",
    {
      command: `trap 'echo > job-term' TERM; echo $$ > job-group; while :; do sleep 0.05; done`,
      timeout: 1
    }
  ]
]);

function jobPlan(scenario: string): Call[] | undefined {
  const abort = /^job-abort-id (\S+)$/.exec(scenario)?.[1];
  if (abort) return [{ tool: "job_abort", job_id: abort }];
  const heldKind = /^held-job-(\w+)$/.exec(scenario)?.[1];
  const kind = heldKind ?? /^job-(\w+?)(?:-hold)?$/.exec(scenario)?.[1];
  const job = kind ? JOB_COMMANDS.get(kind) : undefined;

  return (
    job && [
      {
        tool: "job",
        description: `Fixture ${kind} job`,
        ...job,
        ...(heldKind ? { hold_run: true } : {})
      }
    ]
  );
}

function continuationPlan(scenario: string): Call[] | undefined {
  const abort = /^abort-id ([0-9a-f-]{36})$/.exec(scenario)?.[1];
  if (abort) return [{ tool: "subagent_abort", description: "", prompt: "", task_id: abort }];
  const update = /^update-id ([0-9a-f-]{36}) (steer|follow_up)$/.exec(scenario);
  if (update?.[1])
    return [
      {
        description: "Update existing task",
        task_id: update[1],
        prompt: "input-payload",
        delivery: update[2] === "steer" ? "steer" : "follow_up"
      }
    ];
  const owner = /^owner-resume ([0-9a-f-]{36}) ([0-9a-f-]{36})$/.exec(scenario);
  if (owner?.[1] && owner[2])
    return [
      {
        description: "Resume through owner",
        task_id: owner[1],
        prompt: `update-id ${owner[2]} follow_up`
      }
    ];
  const compact = /^digest-compact ([0-9a-f-]{36})$/.exec(scenario)?.[1];
  if (compact)
    return [
      { description: "Compact child conversation", task_id: compact, prompt: "digest-compact" }
    ];
  const history = /^(extend|history|length)-id ([0-9a-f-]{36})$/.exec(scenario);
  if (history?.[2])
    return [
      {
        description: "Resumed history",
        task_id: history[2],
        prompt:
          new Map([
            ["extend", "nested-background"],
            ["length", "length"]
          ]).get(history[1] ?? "") ?? "history-context"
      }
    ];
  const command = /^command-id ([0-9a-f-]{36})$/.exec(scenario)?.[1];
  if (command)
    return [{ description: "Resume with a command", task_id: command, prompt: "/subagents list" }];
  const resumedStubborn = /^stubborn-id ([0-9a-f-]{36})$/.exec(scenario)?.[1];

  return resumedStubborn
    ? [{ description: "Resume stubborn", prompt: "ignore-abort", task_id: resumedStubborn }]
    : undefined;
}

function paddedPlan(scenario: string): Call[] | undefined {
  const padded = /^padded-id ([0-9a-f-]{36})$/.exec(scenario)?.[1];

  return padded
    ? [
        {
          description: "Resume a large session",
          task_id: padded,
          prompt: `padded\n${"x".repeat(PADDED_PROMPT_BYTES)}`
        }
      ]
    : undefined;
}

function selectionPlan(scenario: string): Call[] | undefined {
  if (scenario === "delegate-reasoning")
    return [
      {
        description: "Fixture selection task",
        prompt: "report-selection",
        model: REASONING_MODEL,
        thinking: "high"
      }
    ];
  const resumed = /^selection-id ([0-9a-f-]{36})(?: model=(\S+))?(?: thinking=(\S+))?$/.exec(
    scenario
  );
  if (!resumed?.[1]) return;

  return [
    {
      description: "Resume selection",
      task_id: resumed[1],
      prompt: "report-selection",
      ...(resumed[2] ? { model: `${FIXTURE_PROVIDER}/${resumed[2]}` } : {}),
      ...(resumed[3] ? { thinking: resumed[3] } : {})
    }
  ];
}

export const LAUNCH_FLAG = "fixture-launch";

const owned = (flag: string, owner: string) =>
  `launch_args cannot contain ${flag}: use the ${owner} parameter`;

export const REJECTED_LAUNCH_ARGS: readonly (readonly [string, string])[] = [
  ["--model", owned("--model", "model")],
  ["--provider", owned("--provider", "model")],
  ["--thinking", owned("--thinking", "thinking")],
  ["--session", owned("--session", "task_id")],
  ["--session-id", owned("--session-id", "task_id")],
  ["--no-session", owned("--no-session", "task_id")],
  ["--fork", owned("--fork", "task_id")],
  ["-c", owned("-c", "task_id")],
  ["--continue", owned("--continue", "task_id")],
  ["-r", owned("-r", "task_id")],
  ["--resume", owned("--resume", "task_id")],
  ["--session-id=fixture", owned("--session-id", "task_id")],
  [
    "--",
    "launch_args cannot contain --: it ends Pi's options, and children take the supervisor's project trust"
  ],
  ["--append-system-prompt", "launch_args cannot end with --append-system-prompt: give it a value"]
];

function launchArgsPlan(scenario: string): Call[] | undefined {
  const launchArgs = [`--${LAUNCH_FLAG}`, "marker"];
  if (scenario === "delegate-launch-args")
    return [{ description: "Fixture argv task", prompt: "report-argv", launch_args: launchArgs }];
  if (scenario === "delegate-owned-arg")
    return REJECTED_LAUNCH_ARGS.map(([arg]) => ({
      description: "Fixture owned argument",
      prompt: "report-argv",
      launch_args: [...launchArgs, arg]
    }));
  const resumed = /^argv-id ([0-9a-f-]{36})$/.exec(scenario)?.[1];

  return resumed
    ? [{ description: "Resume argv task", prompt: "report-argv", task_id: resumed }]
    : undefined;
}

export const TEMPLATE_FILE = "templates/fixture.json";

export const TEMPLATE_PROMPTS = ["template-prompt.md", "template-rules.md"];

export const FIXTURE_TEMPLATE = {
  name: "fixture",
  description: "Fixture template",
  model: REASONING_MODEL,
  thinking: "high",
  launchArgs: ["--tools", "read"],
  appendSystemPrompts: TEMPLATE_PROMPTS
};

export const FIXTURE_TEMPLATES = [
  TEMPLATE_FILE,
  { name: "unknown-key", description: "Template with an unknown field", color: "red" },
  {
    name: "no-prompt",
    description: "Template without its prompt file",
    appendSystemPrompts: ["none.md"]
  }
];

const unknownTemplate = (name: string) => `Unknown template ${name}; the templates are fixture`;

export const REJECTED_TEMPLATE_CALLS: readonly (readonly [
  { template: string; launch_args?: string[]; model?: string },
  string
])[] = [
  [{ template: "missing" }, unknownTemplate("missing")],
  [{ template: "unknown-key" }, unknownTemplate("unknown-key")],
  [{ template: "no-prompt" }, unknownTemplate("no-prompt")],
  [
    { template: "fixture", launch_args: ["-t", "bash"] },
    "launch_args cannot contain --tools: template fixture sets it"
  ],
  [
    { template: "fixture", model: "--agent-dir" },
    "model cannot be --agent-dir: Pi would read it and the next argument as an agent directory"
  ]
];

export const ORIGIN_TEMPLATES = ["origin", "system-prompt", "append-system-prompt"] as const;

function templatePlan(scenario: string): Call[] | undefined {
  if (scenario === "delegate-template")
    return [
      {
        description: "Template defaults",
        prompt: "report-launch",
        template: "fixture",
        launch_args: [`--${LAUNCH_FLAG}`, "marker"]
      },
      {
        description: "Template call thinking",
        prompt: "report-launch",
        template: "fixture",
        thinking: "low"
      },
      {
        description: "Template call model",
        prompt: "report-launch",
        template: "fixture",
        model: FIXTURE_MODEL
      }
    ];
  if (scenario === "delegate-project-template")
    return [{ description: "Project template", prompt: "reply", template: "project" }];
  if (scenario === "delegate-origins")
    return ORIGIN_TEMPLATES.map((template) => ({
      description: `Template ${template}`,
      prompt: "report-origins",
      template
    }));
  if (scenario === "template-rejected")
    return REJECTED_TEMPLATE_CALLS.map(([call]) => ({
      description: "Rejected template call",
      prompt: "report-launch",
      ...call
    }));
  const resumed = /^template-resume ([0-9a-f-]{36})$/.exec(scenario)?.[1];

  return resumed
    ? [
        {
          description: "Template resume",
          prompt: "report-launch",
          template: "fixture",
          task_id: resumed
        }
      ]
    : undefined;
}

function supervisorPlan(scenario: string, completed = 0): Call[] | undefined {
  const continuation = [
    continuationPlan,
    paddedPlan,
    selectionPlan,
    launchArgsPlan,
    templatePlan,
    jobPlan
  ].reduce<Call[] | undefined>((plan, next) => plan ?? next(scenario), undefined);
  if (continuation) return continuation;
  if (scenario === "failure-then-reply")
    return supervisorPlan(completed === 0 ? "delegate-launch-error" : "delegate-reply");
  if (scenario === "job-turn")
    return completed === 0
      ? jobPlan("job-barrier")
      : [{ tool: "read", path: ".pi-subagents-fixture" }];
  if (scenario === "promote-pair")
    return [
      { description: "Promote after usage", prompt: "activity-promote" },
      { description: "Abort foreground", prompt: "slow" }
    ];
  if (scenario === "background-pair")
    return [
      { description: "Fast background task", prompt: "finite", background: true },
      { description: "Late background task", prompt: "finite-late", background: true }
    ];
  if (scenario === "activity-pair")
    return [
      { description: "Read activity task", prompt: "activity-read" },
      { description: "Write activity task", prompt: "activity-write" }
    ];
  const nested = new Map([
    ["background-idle", "finite-idle"],
    ["background-busy", "finite"],
    ["background-late", "finite-late"],
    ["background-error", "finite"],
    ["background-busy-error", "finite"],
    ["background-settle-error", "finite-settle"],
    ["background-retry", "finite-late"],
    ["background-slow", "slow"],
    ["background-stubborn", "ignore-abort"],
    ["background-nested-stubborn", "background-stubborn"],
    ["background-group-zombie", "group-zombie"],
    ["background-nested-zombie", "background-group-zombie"],
    ["background-abort-tool", "abort-tool"],
    ["background-input", "input-hold"],
    ["background-settling", "settle-hold"],
    ["background-exiting", "exit-hold"],
    ["background-owner", "background-input"],
    ["background-owner-live", "owner-linger"],
    ["background-digest", "activity-digest"],
    ["owner-linger", "reply"],
    ["owner-linger-abort", "slow"],
    ["nested-background", "background-idle"],
    ["nested-slow", "background-slow"],
    ["nested-error", "background-error"],
    ["nested-stubborn", "background-stubborn"],
    ["nested-dialog", "delegate-dialog"],
    ["nested-depth", "delegate-tools"],
    ["nested-capacity", "delegate-reply"],
    ["nested-failure", "failure-then-reply"],
    ["nested-foreground", "delegate-slow"]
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
    ["delegate-command", "/fixture-run"],
    ["delegate-duplicate-slot", "/fixture-duplicate-slot"],
    ["delegate-error", "error"],
    ["delegate-cancelled", "cancelled"],
    ["delegate-shutdown-blocked", "shutdown-blocked"],
    ["delegate-group-survivor", "group-survivor"],
    ["delegate-slow", "slow"],
    ["delegate-stubborn", "ignore-abort"],
    ["delegate-remember", "remember"],
    ["delegate-dialog", "dialog"],
    ["delegate-selection", "selection"],
    ["delegate-editor", "editor"],
    ["delegate-late-dialogs", "late-dialogs"],
    ["delegate-trust", "report-trust"],
    ["delegate-tools", "report-tools"],
    ["delegate-job", "job-group-hold"],
    ["delegate-job-zombie", "job-zombie-hold"]
  ]).get(scenario);
  if (child) return [{ description: `Fixture ${child} task`, prompt: child }];
  if (scenario === "delegate-display")
    return [
      {
        description: "Review 界面 é 👩‍💻\u001b[31m unsafe label\u001b[0m",
        prompt: [
          "display",
          ...Array.from({ length: 11 }, (_, index) => `Prompt line ${index + 2}`)
        ].join("\n")
      }
    ];
  if (scenario === "delegate-long-label")
    return [{ description: "x".repeat(RECORD_MAX_BYTES + 1), prompt: "remember" }];
  if (scenario === "delegate-launch-error")
    return [
      {
        description: "Fixture launch failure",
        prompt: "reply",
        model: "pi-subagents-missing-provider/no-such-model"
      }
    ];
  if (scenario === "capacity")
    return [
      { description: "First capacity task", prompt: "slow" },
      { description: "Second capacity task", prompt: "reply" },
      { description: "Third capacity task", prompt: "reply" },
      { description: "Overflow capacity task", prompt: "reply" }
    ];
  if (scenario === "capacity-held")
    return [
      { description: "First capacity task", prompt: "capacity-hold-1" },
      { description: "Second capacity task", prompt: "capacity-hold-2" },
      { description: "Third capacity task", prompt: "capacity-hold-3" },
      { description: "Overflow capacity task", prompt: "reply" }
    ];
  const resumed = /^resume-id ([0-9a-f-]{36})$/.exec(scenario)?.[1];

  return resumed
    ? [{ description: "Recall earlier context", prompt: "recall", task_id: resumed }]
    : undefined;
}

function planCall(call: Call, id: string) {
  if (call.tool === "job" || call.tool === "job_abort" || call.tool === "read") {
    const { tool, ...args } = call;

    return fauxToolCall(tool, args, { id });
  }

  const { tool, ...args } = call;
  const arguments_: JsonObject =
    tool === "subagent_abort" ? { task_id: args.task_id ?? "" } : { ...args };

  return fauxToolCall(tool ?? "subagent", arguments_, { id });
}

async function holdFinalReply(scenario: string, signal: AbortSignal | undefined): Promise<void> {
  if (["background-busy", "background-busy-error"].includes(scenario))
    await abortable(pendingResult.promise, signal);
  if (/^job-\w+-hold$/.test(scenario) || ["owner-linger", "owner-linger-abort"].includes(scenario))
    await runRelease(signal);
}

async function abortable(promise: Promise<void>, signal: AbortSignal | undefined): Promise<void> {
  if (!signal) return promise;
  signal.throwIfAborted();

  const aborted = Promise.withResolvers<never>();
  const onAbort = () => aborted.reject(signal.reason);
  signal.addEventListener("abort", onAbort, { once: true });

  try {
    await Promise.race([promise, aborted.promise]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

async function holdToolTurn(
  scenario: string,
  completed: number,
  signal: AbortSignal | undefined
): Promise<void> {
  if (scenario === "job-turn" && completed === 1) await runRelease(signal);
}

async function holdChildReply(scenario: string, signal: AbortSignal | undefined): Promise<void> {
  const held = /^capacity-hold-(\d)$/.exec(scenario)?.[1];
  if (held) await runRelease(signal, `capacity-release-${held}`);
  if (scenario === "finite-idle") await runRelease(signal, IDLE_RELEASE);
  if (["finite-late", "input-hold", "padded"].includes(scenario)) await runRelease(signal);
  if (scenario === "finite-settle") await runRelease(signal, RUN_HELD);
}

async function holdActivityReply(
  scenario: string,
  signal: AbortSignal | undefined,
  message: AssistantMessage
): Promise<void> {
  if (scenario === "activity-promote") {
    message.responseModel = "routed/promote-model";
    await runRelease(signal);
  } else if (scenario !== "activity-digest") await setTimeout(1200, undefined, { signal });
}

async function releaseLateTask(scenario: string, completions: number): Promise<void> {
  if (scenario === "background-pair" && completions === 1)
    await writeFile(join(process.cwd(), "run-release"), "");
}

async function holdResultReply(
  scenario: string,
  completions: number,
  signal: AbortSignal | undefined
): Promise<void> {
  if (
    scenario === "background-idle" &&
    completions &&
    existsSync(join(process.cwd(), "result-hold"))
  )
    await runRelease(signal, "result-release");
}

function startGroupZombie(scenario: string): void {
  if (scenario === "group-zombie")
    spawn("perl", ["-MPOSIX", "-e", GROUP_ZOMBIE_SCRIPT], {
      cwd: process.cwd(),
      stdio: ["ignore", "inherit", "inherit"]
    });
}

async function runRelease(signal: AbortSignal | undefined, file = "run-release"): Promise<void> {
  while (!existsSync(join(process.cwd(), file))) await setTimeout(25, undefined, { signal });
}

function reportsHold(prompt: string | undefined): boolean {
  return (prompt?.startsWith("held-job-") ?? false) || prompt === "background-settle-error";
}

function nextPromptCommand(): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  const decoder = new StringDecoder("utf8");
  let buffer = "";

  const done = () => {
    process.stdin.off("data", onData);
    process.stdin.off("end", done);
    resolve();
  };

  const onData = (chunk: Buffer) => {
    buffer += decoder.write(chunk);
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    if (
      lines.some((line) => {
        const command: unknown = JSON.parse(line);

        return typeof command === "object" && command !== null && "type" in command
          ? command.type === "prompt"
          : false;
      })
    )
      done();
  };

  process.stdin.on("data", onData);
  process.stdin.once("end", done);

  return promise;
}

function failFinalReply(scenario: string, completions: number): void {
  if (
    ["background-error", "background-busy-error", "background-settle-error"].includes(scenario) &&
    !completions
  )
    throw new Error("Fixture provider error");

  if (scenario === "background-retry" && !retried) {
    retried = true;
    throw new Error("Fixture 503 service unavailable");
  }
}

function abortToolResponse({ message, events, text }: FixtureStreamContext): "toolUse" {
  text("Fixture text before the tool");
  const call = fauxToolCall("bash", { command: "sleep 600" }, { id: "fixture-abort-tool" });
  const contentIndex = message.content.length;
  message.content.push(call);
  events.push({ type: "toolcall_start", contentIndex, partial: message });
  events.push({ type: "toolcall_end", contentIndex, toolCall: call, partial: message });

  return "toolUse";
}

function plainResponse(
  scenario: string,
  context: Parameters<ProviderStreams["stream"]>[1],
  answer: boolean | string
): string {
  if (scenario === "input-payload")
    return `Input occurrences: ${context.messages.filter((item) => item.role === "user" && contentText(item.content) === "input-payload").length}; earlier context: ${context.messages.some((item) => item.role === "user" && contentText(item.content).endsWith("-hold"))}`;
  if (scenario.startsWith("display\n"))
    return "Wide 界面 é 👩‍💻\n\u001b[2J\u001b]0;unsafe title\u0007Literal child text";
  const fixed = FIXED_REPLIES.get(scenario);
  if (fixed !== undefined) return fixed;
  if (scenario === "history-context")
    return JSON.stringify(
      context.messages
        .filter((item) => item.role === "user")
        .map((item) => contentText(item.content))
    );

  if (scenario === "recall") {
    const remembered = context.messages.some(
      (item) => item.role === "user" && contentText(item.content).trim() === "remember"
    );

    return remembered ? "Remembered fixture seed" : "No earlier fixture seed";
  }

  if (scenario === "dialog") return answer === true ? "Dialog accepted" : "Dialog declined";
  if (scenario === "selection")
    return answer === true ? "Selected second option" : "Selected wrong option";
  if (scenario === "editor")
    return answer === true ? "Editor prefill kept" : `Editor answer ${answer}`;
  if (scenario === "report-trust")
    return JSON.stringify({
      approve: process.argv.includes("--approve"),
      no_approve: process.argv.includes("--no-approve")
    });
  if (scenario === "report-argv") return JSON.stringify(process.argv);
  if (scenario === "report-origins")
    return `Origins: ${[...new Set(getCurrentSystemPrompt(context.messages).match(/ORIGIN_\w+/g))].sort().join(" ")}`;
  if (scenario === "report-docs")
    return (
      getCurrentTools(context.messages).find((tool) => tool.name === "subagent")?.description ?? ""
    );

  return [
    "reply",
    "finite",
    "finite-idle",
    "finite-late",
    "finite-settle",
    "shutdown-blocked",
    "group-survivor"
  ].includes(scenario)
    ? "Fixture reply"
    : "Choose a subagents fixture scenario.";
}

function createStream(
  dialogAnswer: () => boolean | string,
  idleWake: () => boolean
): ProviderStreams["streamSimple"] {
  return (model, context, { signal, reasoning }: SimpleStreamOptions = {}) => {
    let userIndex = context.messages.length - 1;

    while (userIndex >= 0) {
      const candidate = context.messages[userIndex];
      if (candidate?.role === "user" && !/<task|<job/.test(contentText(candidate.content))) break;
      userIndex--;
    }

    const user = context.messages[userIndex];
    const prompt = user?.role === "user" ? contentText(user.content).trim() : "";
    const scenario = idleWake() ? "idle-wake" : prompt.replace(/^padded\n[^]*$/, "padded");
    const plannedSteps = ["failure-then-reply", "job-turn"].includes(scenario) ? 2 : 1;
    if (scenario === "abort-tool")
      return createFixtureStream({
        model,
        signal,
        run: async (stream) => abortToolResponse(stream)
      });
    if (scenario === "length")
      return createFixtureStream({ model, signal, run: async () => "length" });
    if (scenario === "late-dialogs")
      return createFixtureStream({
        model,
        signal,
        run: async ({ text }) => {
          await abortable(lateEditorAnswer, AbortSignal.timeout(STEP_TIMEOUT_MS));
          text("Late dialogs answered");

          return "stop";
        }
      });
    if (scenario === "report-selection" || scenario === "report-launch")
      return createFixtureStream({
        model,
        signal,
        run: async ({ text }) => {
          const selection = `Selection: ${model.provider}/${model.id}:${reasoning ?? "off"}`;
          text(
            scenario === "report-launch"
              ? `${selection}\n${JSON.stringify(process.argv)}`
              : selection
          );

          return "stop";
        }
      });
    let requestSignal = signal;
    if (scenario === "ignore-abort") requestSignal = undefined;
    else if (scenario === "cancelled")
      requestSignal = AbortSignal.abort(new Error("Fixture child cancelled"));

    return createFixtureStream({
      model,
      signal: requestSignal,
      async run({ message, events, text }) {
        message.usage.input = 10;
        message.usage.output = 5;
        message.usage.totalTokens = 15;
        message.usage.cost.total = 0.001;
        const results = context.messages
          .slice(userIndex + 1)
          .filter((item) => item.role === "toolResult");
        const plan = supervisorPlan(scenario, results.length);

        if (plan) {
          const completed = results.length >= plannedSteps;

          if (completed) {
            const completions = context.messages
              .slice(userIndex + 1)
              .filter(
                (item) =>
                  item.role === "user" &&
                  /<summary>Background (task|job) (completed|failed|cancelled):/.test(
                    contentText(item.content)
                  )
              );
            if (!completions.length) await holdFinalReply(scenario, signal);
            failFinalReply(scenario, completions.length);
            await releaseLateTask(scenario, completions.length);
            await holdResultReply(scenario, completions.length, signal);
            text(
              `Supervisor finished; background results ${completions.length}\n${results.map((item) => contentText(item.content)).join("\n")}\n${completions.map((item) => contentText(item.content)).join("\n")}`
            );

            return "stop";
          }

          await holdToolTurn(scenario, results.length, signal);

          for (const [index, args] of plan.entries()) {
            const call = planCall(args, `fixture-subagent-${userIndex}-${results.length}-${index}`);
            message.content.push(call);
            events.push({ type: "toolcall_start", contentIndex: index, partial: message });
            events.push({
              type: "toolcall_delta",
              contentIndex: index,
              delta: JSON.stringify(call.arguments),
              partial: message
            });
            events.push({
              type: "toolcall_end",
              contentIndex: index,
              toolCall: call,
              partial: message
            });
          }

          return "toolUse";
        }

        if (scenario === "error") throw new Error("Fixture provider error");

        if (
          ["activity-read", "activity-write", "activity-promote", "activity-digest"].includes(
            scenario
          )
        ) {
          const hadTool = context.messages
            .slice(userIndex + 1)
            .some((item) => item.role === "toolResult");

          if (hadTool) {
            await holdActivityReply(scenario, signal, message);
            text("Activity fixture finished");

            return "stop";
          }

          const call =
            scenario !== "activity-write"
              ? fauxToolCall(
                  "read",
                  { path: ".pi-subagents-fixture" },
                  { id: "shared-activity-call" }
                )
              : fauxToolCall(
                  "write",
                  { path: "activity.txt", content: "Fixture activity\n" },
                  { id: "shared-activity-call" }
                );
          if (scenario === "activity-digest")
            message.content.push({ type: "thinking", thinking: "DO_NOT_SHOW_THINKING" });
          const contentIndex = message.content.length;
          message.content.push(call);
          events.push({ type: "toolcall_start", contentIndex, partial: message });
          events.push({ type: "toolcall_end", contentIndex, toolCall: call, partial: message });

          return "toolUse";
        }

        await holdChildReply(scenario, signal);

        if (scenario === "idle-wake") {
          text(
            `Idle continuation prepared: ${getCurrentSystemPrompt(context.messages).includes("SUBAGENTS_PREPARED_CONTEXT")}`
          );

          return "stop";
        }

        if (scenario === "report-tools") {
          text(
            `subagent available: ${getCurrentTools(context.messages).some((tool) => tool.name === "subagent")}`
          );

          return "stop";
        }

        const reported = new Map([
          ["report-subagent-tools", "subagent"],
          ["report-job-tools", "job"]
        ]).get(scenario);

        if (reported) {
          const names = getCurrentTools(context.messages).map((tool) => tool.name);
          text(
            `${reported} tools: ${names.includes(reported)} ${names.includes(`${reported}_abort`)}`
          );

          return "stop";
        }

        if (scenario === "report-context") {
          text(
            context.messages
              .filter((item) => item.role === "user")
              .map((item) => contentText(item.content))
              .join("\n")
          );

          return "stop";
        }

        if (scenario === "slow" || scenario === "group-zombie") {
          startGroupZombie(scenario);
          await setTimeout(60_000, undefined, { signal });
          text("Fixture slow reply");

          return "stop";
        }

        if (scenario === "ignore-abort") {
          const hadTool = context.messages
            .slice(userIndex + 1)
            .some((item) => item.role === "toolResult");

          if (!hadTool) {
            const call = fauxToolCall(
              "bash",
              { command: "printf completed > interrupted-effect; sleep 600" },
              { id: "fixture-sleep" }
            );
            message.content.push(call);
            events.push({ type: "toolcall_start", contentIndex: 0, partial: message });
            events.push({
              type: "toolcall_delta",
              contentIndex: 0,
              delta: JSON.stringify(call.arguments),
              partial: message
            });
            events.push({
              type: "toolcall_end",
              contentIndex: 0,
              toolCall: call,
              partial: message
            });

            return "toolUse";
          }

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
  pi.registerCommand("fixture-reload", {
    description: "Reload the fixture extensions",
    handler: async (_args, ctx) => {
      await ctx.reload();
    }
  });
  pi.registerCommand("fixture-tree", {
    description: "Select a fixture parent entry",
    handler: async (id, ctx) => {
      await ctx.navigateTree(id.trim(), { summarize: false });
    }
  });
  pi.registerCommand("fixture-parent-fork", {
    description: "Fork a fixture parent entry",
    handler: async (id, ctx) => {
      await ctx.fork(id.trim(), { position: "at" });
    }
  });
  pi.registerCommand("fixture-no-data-entry", {
    description: "Append a custom entry without data",
    handler: async () => {
      pi.appendEntry("pi-subagents-fixture.no-data");
    }
  });
  let commandStarted: (() => void) | undefined;
  pi.on("agent_start", () => commandStarted?.());
  pi.registerCommand("fixture-run", {
    description: "Start model work from a handled command",
    handler: async () => {
      const started = Promise.withResolvers<void>();
      commandStarted = () => started.resolve();
      pi.sendUserMessage("finite");
      await started.promise;
      commandStarted = undefined;
    }
  });
  pi.registerCommand("fixture-duplicate-slot", {
    description: "Send one slot request twice, then reply",
    handler: async (_args, ctx) => {
      const request = {
        kind: "slot-request",
        request_id: "fixture-duplicate-slot",
        owner: processTaskId ?? ""
      } as const;
      send(ctx.ui, request);
      send(ctx.ui, request);
      const started = Promise.withResolvers<void>();
      commandStarted = () => started.resolve();
      pi.sendUserMessage("reply");
      await started.promise;
      commandStarted = undefined;
    }
  });
  let ignoreShutdown = false;
  let noisyShutdown = false;
  let answer: boolean | string = false;
  let settleHold = false;
  let exitHold = false;
  let digestCompact = false;
  let digestHold = false;
  let idleWake = false;
  let idleRelease = false;
  let reportHold = false;
  pi.events.on(PENDING_RESULT_CHANNEL, () => {
    pendingResult.resolve();
  });
  pi.events.on(HOLD_CHANNEL, () => {
    if (reportHold) writeFileSync(join(process.cwd(), RUN_HELD), "");
  });
  pi.on("before_agent_start", async (event, ctx) => {
    idleWake = event.messageType === "custom";
    const prompt = event.messageType === "user" ? event.prompt : undefined;

    if (event.messageType === "user") {
      pendingResult = Promise.withResolvers<void>();
      retried = false;
    }

    reportHold = reportsHold(prompt);
    idleRelease = prompt === "background-idle";
    if (idleRelease) await rm(join(ctx.cwd, IDLE_RELEASE), { force: true });
    digestCompact = prompt === "digest-compact";
    digestHold = prompt === "activity-digest";
    settleHold = prompt === "settle-hold";
    exitHold = prompt === "exit-hold";
    ignoreShutdown = [
      "ignore-abort",
      "shutdown-blocked",
      "group-survivor",
      "group-zombie"
    ].includes(prompt ?? "");

    if (prompt === "group-survivor") {
      spawn("sh", ["-c", "trap '' TERM; exec sleep 600"], { cwd: ctx.cwd, stdio: "ignore" });
      process.removeAllListeners("SIGTERM");
    }

    if (prompt === "background-group-zombie") {
      noisyShutdown = true;
      await writeStderr(`${STDERR_NOISE}fixture progress 50%`);
    }

    if (prompt === "dialog")
      answer = await ctx.ui.confirm("Fixture question", "Continue this child task?", {
        timeout: STEP_TIMEOUT_MS
      });
    if (prompt === "selection")
      answer =
        (await ctx.ui.select("Fixture selection", ["Same", "\u001b[31mSame\u001b[0m"])) ===
        "\u001b[31mSame\u001b[0m";

    if (prompt === "control-text")
      await ctx.ui.select(`Control dialog ${CONTROL_TEXT}`, [
        `Control option ${CONTROL_TEXT}`,
        "Plain"
      ]);

    if (prompt === "editor") {
      const received = await ctx.ui.editor("Fixture editor", EDITOR_PREFILL);
      answer =
        received === EDITOR_PREFILL ||
        (received === undefined
          ? "cancelled"
          : createHash("sha256").update(received).digest("hex"));
    }

    if (prompt === "late-dialogs")
      for (const [method, file] of Object.entries(LATE_DIALOG_ANSWERS)) {
        const dialog =
          method === "select"
            ? ctx.ui.select("Fixture late selection", ["First", "Second"])
            : ctx.ui.editor("Fixture late editor", "Late prefill");
        const written = dialog.then((received) =>
          writeFile(join(ctx.cwd, file), received === undefined ? "cancelled" : `value ${received}`)
        );
        if (method === "editor") lateEditorAnswer = written;
        else void written;
      }

    return { systemPrompt: `${event.systemPrompt}\nSUBAGENTS_PREPARED_CONTEXT` };
  });
  pi.on("tool_result", async (_event, ctx) => {
    if (!digestHold) return;
    await writeFile(join(ctx.cwd, "digest-ready"), "ready");
    while (!existsSync(join(ctx.cwd, "digest-release"))) await setTimeout(25);
  });
  pi.on("turn_end", async (event, ctx) => {
    if (!idleRelease || event.message.role !== "assistant" || event.message.stopReason !== "stop")
      return;
    idleRelease = false;
    await writeFile(join(ctx.cwd, IDLE_RELEASE), "");
  });
  pi.on("agent_before_settle", async () => {
    if (digestCompact) {
      const usage = { ...zeroUsage(), input: 7, output: 3, totalTokens: 10 };
      usage.cost.total = 0.001;

      return {
        entries: [
          {
            type: "compaction",
            summary: "Digest fixture summary",
            firstKeptEntryId: null,
            usage
          }
        ]
      };
    }
  });
  pi.on("session_before_compact", async (_event, ctx) => {
    if (!existsSync(join(ctx.cwd, "compact-hold"))) return;
    await writeFile(join(ctx.cwd, "compact-held"), "");
    while (!existsSync(join(ctx.cwd, "compact-release"))) await setTimeout(25);
  });
  pi.on("agent_settled", async (_event, ctx) => {
    if (!settleHold) return;
    settleHold = false;
    const input = nextPromptCommand();
    await writeFile(join(ctx.cwd, "settle-ready"), ctx.sessionManager.getSessionId());
    await input;
  });
  pi.on("session_shutdown", async () => {
    if (exitHold) {
      await writeFile(join(process.cwd(), "exit-ready"), "ready");
      await runRelease(undefined, "exit-release");
    }

    if (noisyShutdown) await writeStderr(STDERR_NOISE);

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
        },
        {
          id: "reasoning",
          name: "Offline subagents reasoning fixture",
          api: FIXTURE_PROVIDER,
          provider: FIXTURE_PROVIDER,
          baseUrl: "http://localhost.invalid",
          reasoning: true,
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
