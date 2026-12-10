import { toToolSchema } from "@pi-mono/libs/tool-schema";
import { MODEL_THINKING_LEVELS } from "@pi-mono/utils/thinking-levels";
import { z } from "zod";

import { deliverySchema } from "../details.ts";

export const LAUNCH_ARGS_MAX_ITEMS = 32;

export const LAUNCH_ARG_MAX_LENGTH = 2048;

export const launchArgsSchema = z
  .array(z.string().max(LAUNCH_ARG_MAX_LENGTH))
  .max(LAUNCH_ARGS_MAX_ITEMS);

export const toolInputSchema = z.strictObject({
  delivery: deliverySchema
    .optional()
    .describe(
      "For input to an active task. follow_up (default) waits until the current work finishes; steer arrives after the current tool calls finish, before the next model request."
    ),
  background: z
    .boolean()
    .optional()
    .describe(
      "Run independent work in the background. To run parallel foreground calls when you need every result before you act, omit it, or set false when a template sets true. Set true only when you will do other work or act on each result as it arrives."
    ),
  description: z.string().min(1).describe("A short label for the task."),
  prompt: z
    .string()
    .min(1)
    .describe(
      "The detailed task for the child to perform, or new input for an existing conversation."
    ),
  task_id: z.string().min(1).optional().describe("The full ID of a task you own."),
  model: z
    .string()
    .min(1)
    .optional()
    .describe(
      "A provider/id model. Set it only to override the default: the template's model if it sets one; otherwise, on resume, the latest run's requested model, and for a new task, your current model. If the default model is unavailable, because Pi cannot resolve it or its provider rejects it or cannot be reached, choose another; `pi --list-models` lists available models."
    ),
  thinking: z
    .enum(MODEL_THINKING_LEVELS)
    .optional()
    .describe(
      "Set it only to override the default: the template's level if it sets one; otherwise, on resume, the latest run's requested level, and for a new task, your current level."
    ),
  launch_args: launchArgsSchema
    .optional()
    .describe(
      'Extra Pi CLI arguments for the child process, such as ["--no-extensions", "-e", "path"]. Defaults to the task\'s previous value on resume, where [] clears it. A template\'s arguments follow these, and with a template the previous value is not used.'
    ),
  template: z
    .string()
    .min(1)
    .optional()
    .describe(
      "The name of a template from the list in this description. On a resume, set it only to apply a template's settings; without one, omitted fields reuse the latest run's requested values."
    )
});

const OWNED_FLAGS: ReadonlyMap<string, string> = new Map([
  ["--model", "model"],
  ["--provider", "model"],
  ["--thinking", "thinking"],
  ...[
    "--session",
    "--session-id",
    "--no-session",
    "--fork",
    "-c",
    "--continue",
    "-r",
    "--resume"
  ].map((flag): [string, string] => [flag, "task_id"])
]);

function takeAgentDirs(args: readonly string[]): {
  agentDirs: [index: number, dir: string | undefined][];
  rest: [index: number, arg: string][];
} {
  const agentDirs: [number, string | undefined][] = [];
  const rest: [number, string][] = [];
  let ended = false;

  const tokens = args.entries();

  for (const [index, arg] of tokens) {
    if (!ended && arg === "--agent-dir") agentDirs.push([index + 1, tokens.next().value?.[1]]);
    else {
      ended ||= arg === "--";
      rest.push([index, arg]);
    }
  }

  return { agentDirs, rest };
}

const VALUE_FLAGS: ReadonlySet<string> = new Set([
  "--api-key",
  "--system-prompt",
  "--append-system-prompt",
  "--name",
  "-n",
  "--session-dir",
  "--models",
  "--tools",
  "-t",
  "--exclude-tools",
  "-xt",
  "--export",
  "--extension",
  "-e",
  "--skill",
  "--prompt-template",
  "--theme"
]);

const flagName = (arg: string) => arg.split("=", 1)[0] ?? arg;

function options(args: readonly string[]) {
  const { agentDirs, rest } = takeAgentDirs(args);
  const pairs: [flag: string, value: [number, string] | undefined][] = [];

  const tokens = rest.values();
  for (const [, arg] of tokens)
    pairs.push([arg, VALUE_FLAGS.has(arg) ? tokens.next().value : undefined]);

  return { agentDirs, pairs };
}

export function checkLaunchArgs(args: readonly string[], field = "launch_args"): void {
  for (const arg of args) {
    const flag = flagName(arg);
    const owner = OWNED_FLAGS.get(flag);
    if (owner) throw new Error(`${field} cannot contain ${flag}: use the ${owner} parameter`);
    if (arg === "--")
      throw new Error(
        `${field} cannot contain --: it ends Pi's options, and children take the supervisor's project trust`
      );
  }

  const { agentDirs, rest } = takeAgentDirs(args);
  if (agentDirs.some(([, dir]) => !dir))
    throw new Error(`${field} cannot contain --agent-dir without a directory`);

  const last = rest.at(-1)?.[1];
  if (last !== undefined && VALUE_FLAGS.has(last))
    throw new Error(`${field} cannot end with ${last}: give it a value`);
}

const PATH_FLAGS: ReadonlySet<string> = new Set([
  "--extension",
  "-e",
  "--skill",
  "--prompt-template",
  "--theme"
]);

const REMOTE_SOURCE = /^(?:builtin:|npm:|git:|https?:\/\/|ssh:\/\/)/;

export function resolveLaunchPaths(
  args: readonly string[],
  resolvePath: (path: string) => string
): string[] {
  const resolved = [...args];
  const { agentDirs, pairs } = options(args);

  for (const [index, dir] of agentDirs) {
    if (dir !== undefined && !dir.startsWith("file://")) resolved[index] = resolvePath(dir);
  }

  for (const [owner, value] of pairs) {
    if (!value) continue;
    const [index, arg] = value;
    const remote = (owner === "-e" || owner === "--extension") && REMOTE_SOURCE.test(arg);
    const local = !remote && !arg.startsWith("file://");
    if (PATH_FLAGS.has(owner) && local) resolved[index] = resolvePath(arg);
  }

  return resolved;
}

const LIST_FLAGS: ReadonlySet<string> = new Set([...PATH_FLAGS, "--append-system-prompt"]);

const FLAG_ALIASES: ReadonlyMap<string, string> = new Map([
  ["-t", "--tools"],
  ["-xt", "--exclude-tools"],
  ["-n", "--name"]
]);

function singleValueFlags(args: readonly string[]): string[] {
  const { agentDirs, pairs } = options(args);
  const flags: string[] = agentDirs.length ? ["--agent-dir"] : [];

  for (const [arg] of pairs) {
    const flag = FLAG_ALIASES.get(flagName(arg)) ?? flagName(arg);
    if (VALUE_FLAGS.has(flag) && !LIST_FLAGS.has(flag)) flags.push(flag);
  }

  return flags;
}

export function checkTemplateArgs(
  call: readonly string[],
  template: readonly string[],
  name: string
): void {
  const templateFlags = new Set(singleValueFlags(template));
  const flag = singleValueFlags(call).find((item) => templateFlags.has(item));
  if (flag !== undefined)
    throw new Error(`launch_args cannot contain ${flag}: template ${name} sets it`);
}

export type ToolInput = z.infer<typeof toolInputSchema>;

export const toolParameters = toToolSchema(toolInputSchema);

export const abortInputSchema = z.strictObject({
  task_id: z.string().min(1).describe("The full ID of an active task you own.")
});

export type AbortInput = z.infer<typeof abortInputSchema>;

export const abortParameters = toToolSchema(abortInputSchema);
