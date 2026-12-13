import { z } from "zod";

import type { Template } from "../config.ts";
import type { ToolInput } from "../contract.ts";

export const LAUNCH_ARGS_MAX_ITEMS = 32;

export const LAUNCH_ARG_MAX_LENGTH = 2048;

export const launchArgsSchema = z
  .array(z.string().max(LAUNCH_ARG_MAX_LENGTH))
  .max(LAUNCH_ARGS_MAX_ITEMS);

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
  "--theme",
  "--use-theme",
  "--tui-mode"
]);

const flagName = (arg: string) => arg.split("=", 1)[0] ?? arg;

const NOT_A_VALUE = /^[-@]/;

function options(args: readonly string[]) {
  const { agentDirs, rest } = takeAgentDirs(args);
  const pairs: [flag: string, value: [number, string] | undefined][] = [];

  for (let at = 0; at < rest.length; at++) {
    const arg = rest[at]?.[1] ?? "";
    const next = rest[at + 1];
    const optional = arg.startsWith("--") && !arg.includes("=");
    const takes =
      VALUE_FLAGS.has(arg) || (optional && next !== undefined && !NOT_A_VALUE.test(next[1]));
    pairs.push([arg, takes ? next : undefined]);
    if (takes) at++;
  }

  return { agentDirs, pairs };
}

export function lastFlagValue(args: readonly string[], flag: string): string | undefined {
  const values = options(args).pairs.flatMap(([arg, value]) =>
    arg === flag && value ? [value[1]] : []
  );

  return values.at(-1);
}

export function checkLaunchArgs(args: readonly string[], field = "launch_args"): void {
  for (const arg of args) {
    const flag = flagName(arg);
    const owner = OWNED_FLAGS.get(flag);
    if (owner) throw new Error(`${field} cannot contain ${flag}: use the ${owner} parameter`);
    if (flag === "--mode")
      throw new Error(`${field} cannot contain --mode: a child always runs in RPC mode`);
    if (arg === "--")
      throw new Error(
        `${field} cannot contain --: it ends Pi's options, and children take the supervisor's project trust`
      );
  }

  const { agentDirs, pairs } = options(args);
  if (agentDirs.some(([, dir]) => !dir))
    throw new Error(`${field} cannot contain --agent-dir without a directory`);

  const [last, value] = pairs.at(-1) ?? [];
  if (last !== undefined && VALUE_FLAGS.has(last) && !value)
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

function flagValues(args: readonly string[]): Map<string, string | true> {
  const { agentDirs, pairs } = options(args);
  const values = new Map<string, string | true>();
  const agentDir = agentDirs.at(-1)?.[1];
  if (agentDir !== undefined) values.set("--agent-dir", agentDir);

  for (const [arg, value] of pairs) {
    if (!arg.startsWith("-")) continue;
    const flag = FLAG_ALIASES.get(flagName(arg)) ?? flagName(arg);
    const inline = arg.includes("=") ? arg.slice(arg.indexOf("=") + 1) : undefined;
    if (!LIST_FLAGS.has(flag)) values.set(flag, inline ?? value?.[1] ?? true);
  }

  return values;
}

function checkTemplateArgs(
  call: readonly string[],
  template: readonly string[],
  name: string
): void {
  const templateValues = flagValues(template);

  for (const [flag, value] of flagValues(call)) {
    if (templateValues.has(flag) && templateValues.get(flag) !== value)
      throw new Error(
        `launch_args cannot set ${flag}: template ${name} sets it to another value. Remove it to use the template's value, or call without the template`
      );
  }
}

export function applyTemplate(
  request: ToolInput,
  templates: ReadonlyMap<string, Template>
): ToolInput {
  const { template: name, ...call } = request;
  if (name === undefined) return request;
  const template = templates.get(name);

  if (!template) {
    const names = [...templates.keys()].join(", ");

    throw new Error(
      names
        ? `Unknown template ${name}; the templates are ${names}`
        : `Unknown template ${name}; no templates are configured`
    );
  }

  checkTemplateArgs(call.launch_args ?? [], template.launchArgs, name);
  const model = call.model ?? template.model;
  const thinking = call.thinking ?? template.thinking;
  const background = call.background ?? template.background;

  return {
    ...call,
    description: `[${name}] ${call.description}`,
    ...(model === undefined ? {} : { model }),
    ...(thinking === undefined ? {} : { thinking }),
    ...(background === undefined ? {} : { background }),
    launch_args: [
      ...(call.launch_args ?? []),
      ...template.launchArgs,
      ...template.appendSystemPrompts.flatMap((path) => ["--append-system-prompt", path])
    ]
  };
}

const SECRET_FLAG = "--api-key";

const MASK = "***";

export function maskSecrets(args: readonly string[]): string[] {
  return args.map((arg, at) => {
    if (arg.startsWith(`${SECRET_FLAG}=`)) return `${SECRET_FLAG}=${MASK}`;

    return args[at - 1] === SECRET_FLAG ? MASK : arg;
  });
}
