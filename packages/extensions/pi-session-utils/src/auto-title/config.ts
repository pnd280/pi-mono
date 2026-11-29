import { readScopedSections } from "@pi-mono/libs/settings-file";
import { compactDisplayText } from "@pi-mono/libs/tui/terminal-text";
import { modelReferenceSchema } from "@pi-mono/utils/model-reference";
import { MODEL_THINKING_LEVELS } from "@pi-mono/utils/thinking-levels";
import { z } from "zod";

const configSchema = z.strictObject({
  model: modelReferenceSchema,
  thinkingLevel: z.enum(MODEL_THINKING_LEVELS)
});
const partialSchema = configSchema.partial();
const sectionSchema = z
  .strictObject({ titleModel: partialSchema.optional(), autoTitle: z.boolean().optional() })
  .optional();

export type TitleConfig = z.output<typeof configSchema>;

/** Whether automatic naming is on, and the title model config or the reason naming cannot use it. */
export type TitleSettings = { autoTitle: boolean } & (
  | { config: TitleConfig }
  | { problem: string }
);

/** Merge trusted cwd overrides without writing settings or choosing fallback models. */
export function loadTitleConfig(
  cwd: string,
  { projectTrusted = false, agentDir }: { projectTrusted?: boolean; agentDir?: string } = {}
): TitleSettings {
  const titleModels: (z.output<typeof partialSchema> | undefined)[] = [];
  let autoTitle = false;

  for (const section of readScopedSections(
    { cwd, projectTrusted, agentDir },
    "ext.pi-session-utils"
  )) {
    const parsed = section.status === "read" ? sectionSchema.safeParse(section.value) : undefined;
    // Invalid settings must not silently route conversation text to a different model.
    if (!parsed?.success)
      return {
        autoTitle: false,
        problem: `Cannot use ext.pi-session-utils settings in ${compactDisplayText(section.path)}. Check access, syntax, the 1 MiB file limit, and the titleModel and autoTitle fields, then /reload.`
      };
    titleModels.push(parsed.data?.titleModel);
    autoTitle = parsed.data?.autoTitle ?? autoTitle;
  }

  const config = configSchema.safeParse(Object.assign({}, ...titleModels)).data;

  return config
    ? { autoTitle, config }
    : {
        autoTitle,
        problem:
          "Configure model and thinkingLevel under ext.pi-session-utils.titleModel in global or trusted project settings.json, then /reload."
      };
}
