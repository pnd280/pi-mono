import { loadScopedSettings } from "@pi-mono/libs/settings-file";
import { modelReferenceSchema } from "@pi-mono/utils/model-reference";
import { MODEL_THINKING_LEVELS } from "@pi-mono/utils/thinking-levels";
import { z } from "zod";

const configSchema = z.strictObject({
  model: modelReferenceSchema,
  thinkingLevel: z.enum(MODEL_THINKING_LEVELS)
});
const partialSchema = configSchema.partial();
const sectionSchema = z.strictObject({
  titleModel: partialSchema.optional(),
  autoTitle: z.boolean().optional()
});

export type TitleSettings = { autoTitle: boolean; warnings: string[] } & (
  | { config: z.output<typeof configSchema> }
  | { problem: string }
);

export function loadTitleConfig(
  cwd: string,
  { projectTrusted }: { projectTrusted: boolean }
): TitleSettings {
  const { global, project, warnings } = loadScopedSettings("ext.pi-session-utils", sectionSchema, {
    cwd,
    projectTrusted
  });
  if (warnings.length)
    return { autoTitle: false, problem: `Naming is off. ${warnings.join(" ")}`, warnings };
  const autoTitle = project?.value.autoTitle ?? global?.value.autoTitle ?? false;
  const config = configSchema.safeParse({
    ...global?.value.titleModel,
    ...project?.value.titleModel
  }).data;

  return config
    ? { autoTitle, config, warnings }
    : {
        autoTitle,
        warnings,
        problem:
          "Configure model and thinkingLevel under ext.pi-session-utils.titleModel in global or trusted project settings.json, then /reload."
      };
}
