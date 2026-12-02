import { homedir } from "node:os";
import { dirname, resolve } from "node:path";

import {
  readScopedSections,
  readSettingsFile,
  type ScopedSection
} from "@pi-mono/libs/settings-file";
import { modelReferenceSchema } from "@pi-mono/utils/model-reference";
import { expandHomePath } from "@pi-mono/utils/paths";
import { MODEL_THINKING_LEVELS } from "@pi-mono/utils/thinking-levels";
import { z } from "zod";

export const thinkingLevelSchema = z.enum(MODEL_THINKING_LEVELS);

const ruleSchema = z.strictObject({
  match: z.string().transform((source, ctx) => {
    try {
      return new RegExp(source);
    } catch {
      ctx.addIssue({ code: "custom", message: "Invalid regular expression." });

      return z.NEVER;
    }
  }),
  model: modelReferenceSchema.optional(),
  thinkingLevel: thinkingLevelSchema.optional()
});

const configSchema = z.strictObject({
  rules: z.array(ruleSchema).optional(),
  applyToManual: z.boolean().optional(),
  applyToAuto: z.boolean().optional(),
  compactionInstructionsFile: z.string().trim().min(1).optional(),
  docs: z.array(z.string().trim().min(1)).optional(),
  statusStep: z.union([z.literal(0), z.null(), z.number().int().min(50_000)]).optional()
});
const sectionSchema = configSchema.optional();

export type CompactSettings = z.input<typeof configSchema>;

type ParsedSettings = z.output<typeof configSchema>;

export type CompactConfig = Omit<
  ParsedSettings,
  "compactionInstructionsFile" | "docs" | "statusStep"
> & {
  instructions?: string;
};

export function selectRule(
  config: Pick<CompactConfig, "rules">,
  model: { provider: string; id: string }
) {
  return config.rules?.find((rule) => rule.match.test(`${model.provider}/${model.id}`));
}

function readSection(section: ScopedSection): ParsedSettings {
  const parsed = section.status === "read" ? sectionSchema.safeParse(section.value) : undefined;

  if (!parsed?.success)
    throw new Error(
      "pi-smart-compact: invalid or unreadable settings. Check ext.pi-smart-compact in global and trusted project settings.json, then /reload."
    );

  const config = parsed.data ?? {};
  const scoped = (entry: string) =>
    resolve(dirname(section.path), expandHomePath(entry, homedir()));
  if (config.compactionInstructionsFile !== undefined)
    config.compactionInstructionsFile = scoped(config.compactionInstructionsFile);
  if (config.docs !== undefined) config.docs = config.docs.map(scoped);

  return config;
}

function readTextFile(path: string, setting: "compactionInstructionsFile" | "docs") {
  try {
    const text = readSettingsFile(path);
    if (text !== undefined) return text.trim();
  } catch {}

  throw new Error(
    `pi-smart-compact: invalid or unreadable file (expected a UTF-8 text file up to 1 MiB). Check ext.pi-smart-compact.${setting}, then /reload.`
  );
}

export function loadCompactConfig(
  cwd: string,
  { projectTrusted = false, agentDir }: { projectTrusted?: boolean; agentDir?: string } = {}
): CompactConfig & { docs?: string; statusStep?: number } {
  const [global, project] = readScopedSections(
    { cwd, projectTrusted, agentDir },
    "ext.pi-smart-compact"
  ).map(readSection);
  const { compactionInstructionsFile, docs, statusStep, ...config } = { ...global, ...project };

  return {
    ...config,
    ...(typeof statusStep === "number" && statusStep > 0 ? { statusStep } : {}),
    ...(compactionInstructionsFile !== undefined && {
      instructions: readTextFile(compactionInstructionsFile, "compactionInstructionsFile")
    }),
    ...(docs !== undefined && {
      docs: docs
        .map((path) => readTextFile(path, "docs"))
        .filter(Boolean)
        .join("\n\n")
    })
  };
}
