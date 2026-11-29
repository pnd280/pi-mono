import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";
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
import {
  createFixtureStream,
  zeroUsage,
  type FixtureStreamContext
} from "@pi-mono/libs/validation/provider";
import { quotePosixShellArgument } from "@pi-mono/utils/shell";

export const FIXTURE_PROVIDER = "subagents-fixture";

export const FIXTURE_MODEL = `${FIXTURE_PROVIDER}/scripted`;

/** A model with thinking levels, unlike the supervisor's. */
const REASONING_MODEL = `${FIXTURE_PROVIDER}/reasoning`;

let retried = false;

/** The `pi.events` channel on which `extension.ts` reports each pending background result. */
export const PENDING_RESULT_CHANNEL = "pi-subagents-fixture:pending-result";

/** A background result is pending in this supervisor process. */
let resultPending = false;

/** The `pi.events` channel on which `extension.ts` reports that a result source holds the run. */
export const HOLD_CHANNEL = "pi-subagents-fixture:hold";

/** A `held-job-<kind>` or `background-settle-error` supervisor creates this file when delivery first waits for its job or task. */
export const RUN_HELD = "run-held";

/** A `background-idle` supervisor creates this file after its final turn for its child. */
const IDLE_RELEASE = "idle-release";

/**
 * A `late-dialogs` child writes the answers that its open select and editor dialogs receive to these files, `cancelled` for a cancelled dialog and `value <answer>` otherwise.
 */
export const LATE_DIALOG_ANSWERS = { select: "late-select-answer", editor: "late-editor-answer" };

/** Terminal controls in the dialog and reply of a `control-text` child: an erase, a window title, and a C1 erase. */
export const CONTROL_TEXT = "\u001b[2J\u001b]0;unsafe title\u0007\u009b2J";

const FIXED_REPLIES = new Map([
  ["remember", "Fixture seed recorded"],
  ["control-text", `Control reply ${CONTROL_TEXT}`]
]);

/** An editor prefill that the supervisor shows sanitised and cut: tabs, CRLF, and over 2,000 lines. */
const EDITOR_PREFILL = Array.from(
  { length: 2001 },
  (_, index) => `\tLine ${index}\u001b[31m red\u001b[0m`
).join("\r\n");

/** More stderr output than the 16 KiB and 20 edge lines that a supervisor keeps. */
const STDERR_NOISE = `${"fixture stderr noise ".repeat(30)}\n`.repeat(30);

function writeStderr(text: string): Promise<void> {
  return new Promise((resolve) => process.stderr.write(text, () => resolve()));
}

type Call =
  | {
      /** The called tool; `subagent` when omitted. */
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

/**
 * A Perl script that moves to its own process group and leaves a zombie child in the group of its starter. The script reaps the zombie only on SIGTERM. A zombie ignores signals, and the script is outside that group, so a forced stop of the group cannot remove the zombie. The script records both PIDs in `zombie-pids`; the test stops it.
 */
const GROUP_ZOMBIE_SCRIPT =
  "$g = getpgrp; setpgid(0, 0); $c = fork; if (!$c) { setpgid(0, $g); exit } " +
  "$SIG{TERM} = sub { waitpid($c, 0); exit }; open F, '>', 'zombie-pids.tmp'; " +
  "print F join(' ', $$, $c); close F; rename 'zombie-pids.tmp', 'zombie-pids'; sleep 600";

/**
 * Fixed job commands; prompt text never becomes a command. They run in the supervisor's working directory, where the tests create the barrier files.
 */
export const JOB_COMMANDS = new Map<string, { command: string; timeout?: number }>([
  ["fast", { command: "printf 'Fixture job output'" }],
  // Leaves `job-ran`, so a test can tell whether the command ran.
  ["marker", { command: ": > job-ran" }],
  [
    "barrier",
    { command: "while [ ! -e job-release ]; do sleep 0.05; done; printf 'Fixture job output'" }
  ],
  // Exits only after delivery waits for it, when the provider creates `run-held`.
  [
    "waited",
    { command: "while [ ! -e run-held ]; do sleep 0.05; done; printf 'Fixture job output'" }
  ],
  // Field 5 of the stat line is the process group. Both sleeps fork into it before the marker, so a stop of the shell alone leaves the group alive.
  ["group", { command: "sleep 600 & sleep 600 & cut -d ' ' -f 5 /proc/$$/stat > job-group; wait" }],
  // A numbered line five times a second until `job-release` exists, for the manual log viewer checks.
  [
    "stream",
    {
      command: `i=0; while [ ! -e job-release ]; do i=$((i + 1)); printf 'Fixture job line %s\\n' "$i"; sleep 0.2; done`
    }
  ],
  // Manual disk-retention check: 64 MiB in paced chunks, then wait with the log still live.
  [
    "retention",
    {
      command: `node -e 'let n = 0; const timer = setInterval(() => { n++; const line = ("Fixture retention chunk " + n).padEnd(63, ".") + "\\n"; process.stdout.write(line.repeat(16384)); process.stdout.write("Fixture retention checkpoint " + n + "\\n"); if (n === 64) clearInterval(timer); }, 100);'; while [ ! -e job-release ]; do sleep 0.05; done; printf 'Fixture retention complete\\n'`
    }
  ],
  ["shell", { command: `printf '%s %s' "$FIXTURE_JOB_SHELL" "$FIXTURE_JOB_PREFIX"` }],
  // A zombie in the job's process group. Its parent holds no job pipe, and the shell waits for it.
  [
    "zombie",
    {
      command: `perl -MPOSIX -e ${quotePosixShellArgument(GROUP_ZOMBIE_SCRIPT)} >/dev/null 2>&1 & wait`
    }
  ],
  [
    "timeout",
    {
      // The shell exits at timeout; its resistant member keeps cleanup active for a late abort.
      command: `sh -c 'trap "" TERM; echo $$ > job-member; exec sleep 600' >/dev/null 2>&1 & while [ ! -s job-member ]; do sleep 0.01; done; echo $$ > job-group; wait`,
      timeout: 1
    }
  ],
  [
    "trapped",
    {
      // The shell records the timeout's SIGTERM in `job-term` and runs on until SIGKILL, so an abort can arrive before it exits.
      command: `trap 'echo > job-term' TERM; echo $$ > job-group; while :; do sleep 0.05; done`,
      timeout: 1
    }
  ]
]);

/**
 * `job-<kind>`, also with `-hold`, starts one job; `held-job-<kind>` starts one with `hold_run`; `job-abort-id <job_id>` aborts one.
 */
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

/** A launch on the reasoning model, then resumes that set only the given fixture model and level. */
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

/** The flag that `report-argv` children accept, so that it can be a launch argument. */
export const LAUNCH_FLAG = "fixture-launch";

/** The error for a launch argument that another `subagent` parameter owns. */
const owned = (flag: string, owner: string) =>
  `launch_args cannot contain ${flag}: use the ${owner} parameter`;

/**
 * Last launch arguments that fail the call, each with its error: every flag that another parameter owns, one in `flag=value` form, `--`, which would hide the extension's trust flag, and a flag that needs a value.
 */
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

/**
 * A launch with launch arguments, one call for each rejected argument in one turn, and a resume that omits them. Each child reports its argv.
 */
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

/** The file of the `fixture` template, relative to the global settings file. */
export const TEMPLATE_FILE = "templates/fixture.json";

/** The prompt files of the `fixture` template, in order, relative to its template file. */
export const TEMPLATE_PROMPTS = ["template-prompt.md", "template-rules.md"];

/** The content of `TEMPLATE_FILE`. */
export const FIXTURE_TEMPLATE = {
  name: "fixture",
  description: "Fixture template",
  model: REASONING_MODEL,
  thinking: "high",
  launchArgs: ["--tools", "read"],
  appendSystemPrompts: TEMPLATE_PROMPTS
};

/**
 * Global templates: `fixture`, from `TEMPLATE_FILE`, is the only valid one. The two inline ones are left out, one for an unknown field and one for a prompt file that does not exist.
 */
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

/**
 * Template calls that fail with `FIXTURE_TEMPLATES`, each with its error: an unknown name, the two templates that are left out, a call flag that the template also sets, and a model that Pi would read as `--agent-dir`, which would replace the template's agent directory with the next argument.
 */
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

/**
 * The global templates that `delegate-origins` calls in one turn, in order: `origin`, whose `launchArgs` name agent directory, extension, and skill paths, and two templates whose `launchArgs` hold a system prompt flag. Each child reports its origins.
 */
export const ORIGIN_TEMPLATES = ["origin", "system-prompt", "append-system-prompt"] as const;

/**
 * Three `fixture` template calls in one turn, which the descriptions name: with launch arguments, with a call thinking level, and with a call model. Each child reports its selection and argv. Also a `fixture` resume of the task that the scenario names, the rejected template calls in one turn, a call of the `project` template, and the `ORIGIN_TEMPLATES` calls.
 */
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
    selectionPlan,
    launchArgsPlan,
    templatePlan,
    jobPlan
  ].reduce<Call[] | undefined>((plan, next) => plan ?? next(scenario), undefined);
  if (continuation) return continuation;
  if (scenario === "failure-then-reply")
    return supervisorPlan(completed === 0 ? "delegate-launch-error" : "delegate-reply");
  // A job, then a tool turn that the model holds until the test creates `run-release`.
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
  // A label of `RECORD_MAX_BYTES`, which the tool schema accepts.
  if (scenario === "delegate-long-label")
    return [{ description: "x".repeat(1024 * 1024), prompt: "remember" }];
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
  // Each child holds until the test creates its `capacity-release-<n>`.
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

/** Keeps the run busy before a final reply without background results. */
async function holdFinalReply(scenario: string, signal: AbortSignal | undefined): Promise<void> {
  // The final reply ends only after the result is pending, so the result arrives while busy.
  if (["background-busy", "background-busy-error"].includes(scenario))
    while (!resultPending) await setTimeout(25, undefined, { signal });
  if (/^job-\w+-hold$/.test(scenario) || ["owner-linger", "owner-linger-abort"].includes(scenario))
    await runRelease(signal);
}

/** Keeps the second `job-turn` tool turn busy until the test releases it. */
async function holdToolTurn(
  scenario: string,
  completed: number,
  signal: AbortSignal | undefined
): Promise<void> {
  if (scenario === "job-turn" && completed === 1) await runRelease(signal);
}

/**
 * Keeps a child running: `finite` briefly; `finite-idle` until `idle-release`; `finite-late` and `input-hold` until `run-release`; `finite-settle` until `run-held`; `capacity-hold-<n>` until `capacity-release-<n>`.
 */
async function holdChildReply(scenario: string, signal: AbortSignal | undefined): Promise<void> {
  const held = /^capacity-hold-(\d)$/.exec(scenario)?.[1];
  if (held) await runRelease(signal, `capacity-release-${held}`);
  if (scenario === "finite") await setTimeout(1500, undefined, { signal });
  // The result reaches the supervisor only after its final turn, so that turn cannot take it.
  if (scenario === "finite-idle") await runRelease(signal, IDLE_RELEASE);
  if (["finite-late", "input-hold"].includes(scenario)) await runRelease(signal);
  // The result arrives only once the supervisor's settlement waits for it.
  if (scenario === "finite-settle") await runRelease(signal, RUN_HELD);
}

/**
 * The promoted task ends when the test releases it after the turn abort. The read and write tasks keep their activity visible for the manual checks.
 */
async function holdActivityReply(scenario: string, signal: AbortSignal | undefined): Promise<void> {
  if (scenario === "activity-promote") await runRelease(signal);
  else if (scenario !== "activity-digest") await setTimeout(1200, undefined, { signal });
}

/** `background-pair` lets its late task finish once the first result has continued the run. */
async function releaseLateTask(scenario: string, completions: number): Promise<void> {
  if (scenario === "background-pair" && completions === 1)
    await writeFile(join(process.cwd(), "run-release"), "");
}

/**
 * Waits until `file` exists or the run is aborted. The test creates `run-release`, except in `background-pair`, whose supervisor creates it for its late task.
 */
async function runRelease(signal: AbortSignal | undefined, file = "run-release"): Promise<void> {
  while (!existsSync(join(process.cwd(), file))) await setTimeout(25, undefined, { signal });
}

/** Whether a supervisor that runs `prompt` creates `RUN_HELD` when delivery first waits. */
function reportsHold(prompt: string | undefined): boolean {
  return (prompt?.startsWith("held-job-") ?? false) || prompt === "background-settle-error";
}

/** Resolves when an RPC `prompt` command reaches this child's stdin, or stdin ends. */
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

/** A final reply without results fails: once without retry, or once with a retryable error. */
function failFinalReply(scenario: string, completions: number): void {
  // `background-busy-error` fails after its held reply, when the result is already ready.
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

/** Text, then a tool call that only an abort ends; Pi then adds an empty message to the run. */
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
  // Each `ORIGIN_<word>` token in the system prompt of this request, once and sorted.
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
    const scenario = idleWake() ? "idle-wake" : prompt;
    const plannedSteps = ["failure-then-reply", "job-turn"].includes(scenario) ? 2 : 1;
    if (scenario === "abort-tool")
      return createFixtureStream({
        model,
        signal,
        run: async (stream) => abortToolResponse(stream)
      });
    // A reply that the output limit cut before any text.
    if (scenario === "length")
      return createFixtureStream({ model, signal, run: async () => "length" });
    if (scenario === "late-dialogs")
      return createFixtureStream({
        model,
        signal,
        // The run holds until the editor dialog has its answer, so the child can still receive it.
        run: async ({ text }) => {
          while (!existsSync(join(process.cwd(), LATE_DIALOG_ANSWERS.editor))) await setTimeout(25);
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
            await holdActivityReply(scenario, signal);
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
          for (let i = 0; i < 60; i++) await setTimeout(1_000, undefined, { signal });
          text("Fixture slow reply");

          return "stop";
        }

        if (scenario === "ignore-abort") {
          const hadTool = context.messages
            .slice(userIndex + 1)
            .some((item) => item.role === "toolResult");

          if (!hadTool) {
            // Only fixed scenarios execute; prompt text never becomes a command or a path.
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
  // Pi's custom entries can have no data.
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
    resultPending = true;
  });
  pi.events.on(HOLD_CHANNEL, () => {
    if (reportHold) writeFileSync(join(process.cwd(), RUN_HELD), "");
  });
  pi.on("before_agent_start", async (event, ctx) => {
    // Only delivery starts runs with a custom message: the idle wake with background results.
    idleWake = event.messageType === "custom";
    const prompt = event.messageType === "user" ? event.prompt : undefined;

    if (event.messageType === "user") {
      resultPending = false;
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

    // A member of this child's process group that ignores SIGTERM and has its own standard streams, so the child's exit on SIGTERM closes the connection while the member runs.
    if (prompt === "group-survivor") {
      spawn("sh", ["-c", "trap '' TERM; exec sleep 600"], { cwd: ctx.cwd, stdio: "ignore" });
      // Pi's RPC mode ignores the first SIGTERM during its shutdown. This child exits on it.
      process.removeAllListeners("SIGTERM");
    }

    // Ordinary stderr output of a child supervisor before its tasks' cleanup failures: more than the kept stderr excerpt, then an unfinished line. Its shutdown writes more output after them.
    if (prompt === "background-group-zombie") {
      noisyShutdown = true;
      await writeStderr(`${STDERR_NOISE}fixture progress 50%`);
    }

    // A zombie in this child's process group. Its parent holds the child's output pipes.
    if (prompt === "group-zombie")
      spawn("perl", ["-MPOSIX", "-e", GROUP_ZOMBIE_SCRIPT], {
        cwd: ctx.cwd,
        stdio: ["ignore", "inherit", "inherit"]
      });
    if (prompt === "dialog")
      // A shorter limit would decline the dialog when a loaded host answers late.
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
      // A changed answer is reported by its SHA-256, so a test can check the exact text received.
      answer =
        received === EDITOR_PREFILL ||
        (received === undefined
          ? "cancelled"
          : createHash("sha256").update(received).digest("hex"));
    }

    // The dialogs stay open while the run streams, so the run can be cancelled with them open.
    if (prompt === "late-dialogs")
      for (const [method, file] of Object.entries(LATE_DIALOG_ANSWERS)) {
        const dialog =
          method === "select"
            ? ctx.ui.select("Fixture late selection", ["First", "Second"])
            : ctx.ui.editor("Fixture late editor", "Late prefill");
        void dialog.then((received) =>
          writeFile(join(ctx.cwd, file), received === undefined ? "cancelled" : `value ${received}`)
        );
      }

    return { systemPrompt: `${event.systemPrompt}\nSUBAGENTS_PREPARED_CONTEXT` };
  });
  // Hold the saved result so paging starts after the assistant's tool-call entry.
  pi.on("tool_result", async (_event, ctx) => {
    if (!digestHold) return;
    await writeFile(join(ctx.cwd, "digest-ready"), "ready");
    while (!existsSync(join(ctx.cwd, "digest-release"))) await setTimeout(25);
  });
  // pi-subagents loads first, so its `turn_end` handler has run and cannot take the result.
  pi.on("turn_end", async (event, ctx) => {
    if (!idleRelease || event.message.role !== "assistant" || event.message.stopReason !== "stop")
      return;
    idleRelease = false;
    await writeFile(join(ctx.cwd, IDLE_RELEASE), "");
  });
  pi.on("agent_before_settle", async () => {
    if (digestCompact) {
      // The usage of the model request that would write the summary.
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
  // While `compact-hold` exists, a compaction holds until the test creates `compact-release`.
  pi.on("session_before_compact", async (_event, ctx) => {
    if (!existsSync(join(ctx.cwd, "compact-hold"))) return;
    await writeFile(join(ctx.cwd, "compact-held"), "");
    while (!existsSync(join(ctx.cwd, "compact-release"))) await setTimeout(25);
  });
  pi.on("agent_settled", async (_event, ctx) => {
    if (!settleHold) return;
    settleHold = false;
    // Pi defers input that arrives during this hook. The hook ends only after the input arrives, so the supervisor sends it before it sees `agent_settled` and cannot collect the run first.
    const input = nextPromptCommand();
    await writeFile(join(ctx.cwd, "settle-ready"), ctx.sessionManager.getSessionId());
    await input;
  });
  pi.on("session_shutdown", async () => {
    // The child exits when the test releases it after the supervisor received the input.
    if (exitHold) {
      await writeFile(join(process.cwd(), "exit-ready"), "ready");
      await runRelease(undefined, "exit-release");
    }

    // pi-subagents loads first, so its handler has written the cleanup failures.
    if (noisyShutdown) await writeStderr(STDERR_NOISE);

    // Pi aborts the run and saves its entries before this event, so the child file is at rest.
    if (ignoreShutdown) await writeFile(join(process.cwd(), "shutdown-ready"), "ready");

    // Keep a handle alive as well as ignoring EOF, so the forced-stop path is observable.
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
