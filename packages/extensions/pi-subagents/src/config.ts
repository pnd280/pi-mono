import {
  loadScopedSettings,
  readSettingsFile,
  resolveSettingsPath,
  type SettingsSource
} from "@pi-mono/libs/settings-file";
import { canonicalKeySchema } from "@pi-mono/libs/tui/keybindings";
import { errorMessage } from "@pi-mono/utils/errors";
import { MODEL_THINKING_LEVELS } from "@pi-mono/utils/thinking-levels";
import { z } from "zod";

import {
  checkLaunchArgs,
  LAUNCH_ARG_MAX_LENGTH,
  LAUNCH_ARGS_MAX_ITEMS,
  launchArgsSchema,
  resolveLaunchPaths
} from "./tasks/tool-schema.ts";

const resultDeliverySchema = z.enum(["turn_end", "settle"]);

export type ResultDelivery = z.output<typeof resultDeliverySchema>;

const sectionSchema = z.strictObject({
  maxDepth: z.int().nonnegative().max(100).optional(),
  maxConcurrent: z.int().positive().max(100).optional(),
  maxQueued: z.int().nonnegative().optional(),
  jobs: z.boolean().optional(),
  resultDelivery: resultDeliverySchema.optional(),
  shortcut: canonicalKeySchema.optional(),
  docs: z.unknown().optional(),
  templates: z.unknown().optional()
});
const docsSchema = z.array(z.string().trim().min(1));
const TEMPLATE_NAME = /^[a-z][a-z0-9-]*$/;
const templateNameSchema = z.string().regex(TEMPLATE_NAME);
const templateSchema = z.strictObject({
  name: templateNameSchema,
  description: z.string().trim().min(1),
  model: z.string().min(1).optional(),
  thinking: z.enum(MODEL_THINKING_LEVELS).optional(),
  background: z.boolean().optional(),
  launchArgs: launchArgsSchema.default([]),
  appendSystemPrompts: z
    .array(z.string().trim().min(1).max(LAUNCH_ARG_MAX_LENGTH))
    .max(LAUNCH_ARGS_MAX_ITEMS)
    .default([])
});

export type Template = Omit<z.output<typeof templateSchema>, "name">;

export type SubagentsConfig = {
  maxDepth: number;
  maxConcurrent: number;
  maxQueued: number;
  jobs: boolean;
  resultDelivery: ResultDelivery;
  shortcut: string;
  templates: ReadonlyMap<string, Template>;
};

type ScopeSettings = Omit<z.output<typeof sectionSchema>, "docs" | "templates"> & {
  docPaths?: string[];
  templates?: Map<string, Template>;
};

function readFile(path: string): string | undefined {
  try {
    return readSettingsFile(path);
  } catch {
    return undefined;
  }
}

const PROMPT_FLAGS: ReadonlySet<string> = new Set(["--system-prompt", "--append-system-prompt"]);

type TemplateRead = { name: string; template: Template } | { name?: string; reason: string };

function readTemplate(value: unknown, path: string): TemplateRead {
  const parsed = templateSchema.safeParse(value);

  if (!parsed.success) {
    const name = z.object({ name: templateNameSchema }).safeParse(value).data?.name;
    const fields = parsed.error.issues.flatMap((issue) =>
      issue.code === "unrecognized_keys" ? issue.keys : issue.path.slice(0, 1).map(String)
    );
    const reason = fields.length
      ? `invalid fields: ${[...new Set(fields)].join(", ")}`
      : "not an object";

    return { ...(name === undefined ? {} : { name }), reason };
  }

  const { name, launchArgs, appendSystemPrompts, ...values } = parsed.data;

  try {
    checkLaunchArgs(launchArgs, "launchArgs");
  } catch (error) {
    return { name, reason: errorMessage(error) };
  }

  const promptFlag = launchArgs.find((arg) => PROMPT_FLAGS.has(arg));
  if (promptFlag !== undefined)
    return {
      name,
      reason: `launchArgs cannot contain ${promptFlag}: Pi can read its value as a file of the project; use appendSystemPrompts`
    };

  const prompts = appendSystemPrompts.map((entry) => resolveSettingsPath(entry, path));
  const unreadable = prompts.find((prompt) => readFile(prompt) === undefined);
  if (unreadable !== undefined) return { name, reason: `${unreadable} could not be read` };

  return {
    name,
    template: {
      ...values,
      launchArgs: resolveLaunchPaths(launchArgs, (entry) => resolveSettingsPath(entry, path)),
      appendSystemPrompts: prompts
    }
  };
}

function readTemplateFile(path: string): TemplateRead {
  const text = readFile(path);
  if (text === undefined) return { reason: "the file could not be read" };
  let value: unknown;

  try {
    value = JSON.parse(text);
  } catch {
    return { reason: "the file is not valid JSON" };
  }

  return readTemplate(value, path);
}

function readTemplates(value: unknown, path: string, warnings: string[]): Map<string, Template> {
  const templates = new Map<string, Template>();
  const entries = z.array(z.unknown()).safeParse(value);

  if (!entries.success) {
    warnings.push(
      `ext.pi-subagents.templates in ${path} is invalid; expected an array of templates and template file paths`
    );

    return templates;
  }

  for (const [index, entry] of entries.data.entries()) {
    const file = typeof entry === "string" ? resolveSettingsPath(entry, path) : undefined;
    const source = file ?? `templates[${index}] in ${path}`;
    const read = file === undefined ? readTemplate(entry, path) : readTemplateFile(file);
    const label = read.name === undefined ? "template" : `template ${read.name}`;

    if ("reason" in read) {
      warnings.push(`${label} from ${source} is left out: ${read.reason}`);
      continue;
    }

    if (templates.has(read.name))
      warnings.push(`${label} from ${source} replaces an earlier template of the same name`);
    templates.set(read.name, read.template);
  }

  return templates;
}

function readSection(
  source: SettingsSource<z.output<typeof sectionSchema>> | undefined,
  warnings: string[]
): ScopeSettings {
  if (!source) return {};
  const { path } = source;
  const { docs, templates, ...limits } = source.value;
  const paths = docs === undefined ? undefined : docsSchema.safeParse(docs);
  if (paths?.success === false)
    warnings.push(`ext.pi-subagents.docs in ${path} is invalid; expected an array of file paths`);

  return {
    ...limits,
    ...(paths?.success
      ? { docPaths: paths.data.map((entry) => resolveSettingsPath(entry, path)) }
      : {}),
    ...(templates === undefined ? {} : { templates: readTemplates(templates, path, warnings) })
  };
}

function readDocs(paths: readonly string[], warnings: string[]): string {
  const docs: string[] = [];

  for (const path of paths) {
    const text = readFile(path);
    if (text === undefined) warnings.push(`${path} could not be read; its docs are left out`);
    else if (text.trim()) docs.push(text.trim());
  }

  return docs.join("\n\n");
}

export function loadConfig(
  cwd: string,
  { projectTrusted }: { projectTrusted: boolean }
): SubagentsConfig & { docs: string; warnings: string[] } {
  const sections = loadScopedSettings("ext.pi-subagents", sectionSchema, { cwd, projectTrusted });
  const { warnings } = sections;
  const global = readSection(sections.global, warnings);
  const project = readSection(sections.project, warnings);
  const docs = readDocs(project.docPaths ?? global.docPaths ?? [], warnings);

  return {
    maxDepth: project.maxDepth ?? global.maxDepth ?? 2,
    maxConcurrent: project.maxConcurrent ?? global.maxConcurrent ?? 8,
    maxQueued: project.maxQueued ?? global.maxQueued ?? 8,
    jobs: project.jobs ?? global.jobs ?? false,
    resultDelivery: project.resultDelivery ?? global.resultDelivery ?? "turn_end",
    shortcut: project.shortcut ?? global.shortcut ?? "ctrl+alt+s",
    templates: new Map([...(global.templates ?? []), ...(project.templates ?? [])]),
    docs,
    warnings
  };
}
