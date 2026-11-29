import { toToolSchema } from "@pi-mono/libs/tool-schema";
import { MODEL_THINKING_LEVELS } from "@pi-mono/utils/thinking-levels";
import { z } from "zod";

import { deliverySchema } from "../details.ts";

/** The bounds of a call's launch arguments, a template's launch arguments, and a template's prompt files. Together with the task label that `Tasks.submit` bounds, they keep a run record below `RECORD_MAX_BYTES`, unless most of the characters are ones that JSON writes as six-byte escapes. */
export const LAUNCH_ARGS_MAX_ITEMS = 32;

export const LAUNCH_ARG_MAX_LENGTH = 2048;

/** Pi CLI arguments for a child, in a call or a template. */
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
      "A provider/id model. Defaults to the template's model, then on resume to the task's previously requested model, then to your current model."
    ),
  thinking: z
    .enum(MODEL_THINKING_LEVELS)
    .optional()
    .describe(
      "Defaults to the template's level, then on resume to the task's previously requested level, then to your current level."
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
    .describe("The name of a template from the list in this description.")
});

/** The `launch_args` flags that other parameters own; each fails the call before any side effect. */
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

/**
 * Pi's first pass over its arguments: up to `--`, it takes out each `--agent-dir` and the token after it, whatever that token is, and parses the remaining tokens only afterwards. Both lists keep each token's index, in order; a missing directory is `undefined`. Pi uses the last directory and reads `--agent-dir=value` as an unknown flag.
 */
function takeAgentDirs(args: readonly string[]): {
  agentDirs: [index: number, dir: string | undefined][];
  rest: [index: number, arg: string][];
} {
  const agentDirs: [number, string | undefined][] = [];
  const rest: [number, string][] = [];
  let taking = false;
  let ended = false;

  for (const [index, arg] of args.entries()) {
    if (taking) {
      taking = false;
      agentDirs.push([index, arg]);
    } else if (ended || arg !== "--agent-dir") {
      ended ||= arg === "--";
      rest.push([index, arg]);
    } else taking = true;
  }

  if (taking) agentDirs.push([args.length, undefined]);

  return { agentDirs, rest };
}

/**
 * Pi's flags that take the next remaining token after the `--agent-dir` pass, whatever it is. Last in `launch_args`, one would take the extension's `--mode`, and the child would wait on stdin instead of starting RPC. No other flag, including those that extensions register, takes the `--mode` that follows the launch arguments.
 */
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

/**
 * Throws when a launch argument is a flag that another parameter owns, alone or as `flag=value`, or `--`, when an `--agent-dir` has no directory, or when the last argument that remains after the `--agent-dir` pairs is a flag that needs a value. A value that equals an owned flag or `--` also fails. Pi reads every argument after `--` as a message, so `--` would hide the extension's trust flag; a trust flag itself is harmless, because the extension's later one wins. The messages name the arguments as `field`.
 */
export function checkLaunchArgs(args: readonly string[], field = "launch_args"): void {
  for (const arg of args) {
    const flag = arg.includes("=") ? arg.slice(0, arg.indexOf("=")) : arg;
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

/** Pi's flags whose local path values a child resolves from its own working directory, besides `--agent-dir`. */
const PATH_FLAGS: ReadonlySet<string> = new Set([
  "--extension",
  "-e",
  "--skill",
  "--prompt-template",
  "--theme"
]);

/**
 * The prefixes of extension sources that Pi's package manager installs or loads by name: built-in, npm, and git sources. Pi reads other forms, such as `github:owner/repo`, as paths in the child's working directory.
 */
const REMOTE_SOURCE = /^(?:builtin:|npm:|git:|https?:\/\/|ssh:\/\/)/;

/**
 * The arguments, in their order, with each `--agent-dir` value and each local path value of a path flag, such as `-e`, replaced by `resolvePath(value)`. Pi converts a `file://` URL to an absolute path. Pi first takes out the `--agent-dir` pairs, then reads the token after a value flag as its value, so a path flag that is another flag's value is not a flag.
 */
export function resolveLaunchPaths(
  args: readonly string[],
  resolvePath: (path: string) => string
): string[] {
  const resolved = [...args];
  const { agentDirs, rest } = takeAgentDirs(args);

  for (const [index, dir] of agentDirs) {
    if (dir !== undefined && !dir.startsWith("file://")) resolved[index] = resolvePath(dir);
  }

  let flag: string | undefined;

  for (const [index, arg] of rest) {
    const owner = flag;
    flag = undefined;

    if (owner !== undefined) {
      const remote = (owner === "-e" || owner === "--extension") && REMOTE_SOURCE.test(arg);
      const local = !remote && !arg.startsWith("file://");
      if (PATH_FLAGS.has(owner) && local) resolved[index] = resolvePath(arg);
    } else if (VALUE_FLAGS.has(arg)) flag = arg;
  }

  return resolved;
}

/** Pi keeps all values of these flags; for the other value flags, the last value wins. */
const LIST_FLAGS: ReadonlySet<string> = new Set([
  "--extension",
  "-e",
  "--skill",
  "--prompt-template",
  "--theme",
  "--append-system-prompt"
]);

const FLAG_ALIASES: ReadonlyMap<string, string> = new Map([
  ["-t", "--tools"],
  ["-xt", "--exclude-tools"],
  ["-n", "--name"]
]);

/** The long name of a flag that takes one value, alone or as `flag=value`. */
function singleValueFlag(arg: string): string | undefined {
  const flag = arg.includes("=") ? arg.slice(0, arg.indexOf("=")) : arg;
  const name = FLAG_ALIASES.get(flag) ?? flag;

  return VALUE_FLAGS.has(name) && !LIST_FLAGS.has(name) ? name : undefined;
}

/** The single-value flags that the arguments set. After the `--agent-dir` pass, Pi reads the token after a value flag as its value. */
function singleValueFlags(args: readonly string[]): string[] {
  const { agentDirs, rest } = takeAgentDirs(args);
  const flags: string[] = agentDirs.length ? ["--agent-dir"] : [];
  let isValue = false;

  for (const [, arg] of rest) {
    if (isValue) {
      isValue = false;
      continue;
    }

    const flag = singleValueFlag(arg);
    if (flag !== undefined) flags.push(flag);
    isValue = VALUE_FLAGS.has(arg);
  }

  return flags;
}

/**
 * Throws when a call's launch argument sets a single-value flag that the template's launch arguments also set. The template's value would replace the call's value without notice.
 */
export function checkTemplateArgs(
  call: readonly string[],
  template: readonly string[],
  name: string
): void {
  const templateFlags = new Set(singleValueFlags(template));

  for (const flag of singleValueFlags(call)) {
    if (templateFlags.has(flag))
      throw new Error(`launch_args cannot contain ${flag}: template ${name} sets it`);
  }
}

export type ToolInput = z.infer<typeof toolInputSchema>;

export const toolParameters = toToolSchema(toolInputSchema);

export const abortInputSchema = z.strictObject({
  task_id: z.string().min(1).describe("The full ID of an active task you own.")
});

export type AbortInput = z.infer<typeof abortInputSchema>;

export const abortParameters = toToolSchema(abortInputSchema);
