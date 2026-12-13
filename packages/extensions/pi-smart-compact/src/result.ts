import type { ContextUsage } from "@earendil-works/pi-coding-agent";
import { modelReferenceSchema } from "@pi-mono/utils/model-reference";
import { MODEL_THINKING_LEVELS } from "@pi-mono/utils/thinking-levels";
import { z } from "zod";

export const compactAcknowledgement = "Compaction requested.";

export const compactArgsSchema = z.strictObject({
  instructions: z.string().describe("What to preserve or emphasize in the summary.").optional()
});

export const contextWindowArgsSchema = z.strictObject({});

export const compactDetailsSchema = z.union([
  z.object({
    scheduled: z.literal(true),
    modelOverride: modelReferenceSchema,
    thinkingLevel: z.enum(MODEL_THINKING_LEVELS)
  }),
  z.object({
    scheduled: z.literal(true),
    modelOverride: z.undefined().optional(),
    thinkingLevel: z.undefined().optional()
  })
]);

export type CompactDetails = z.output<typeof compactDetailsSchema>;

export const contextUsageSchema = z.object({
  tokens: z.number().nonnegative().nullable(),
  contextWindow: z.number().positive(),
  percent: z.number().nonnegative().nullable()
}) satisfies z.ZodType<ContextUsage>;

export const contextStatusType = "pi-smart-compact.context-usage";

export const contextStatusSchema = contextUsageSchema.extend({
  tokens: z.number().nonnegative(),
  percent: z.number().nonnegative(),
  model: z.string(),
  countedBy: z.string().optional()
});

export type ContextStatusDetails = z.output<typeof contextStatusSchema>;
