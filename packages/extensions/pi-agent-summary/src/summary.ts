import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { MODEL_THINKING_LEVELS } from "@pi-mono/utils/thinking-levels";
import { z } from "zod";

import { counterSchema, maxCounters } from "./counters.ts";

export const summaryEntryType = "pi-agent-summary.summary";

export const milestoneChannel = "pi-agent-summary:milestone";

export const maxMilestones = 20;

export const milestoneSchema = z.object({ text: z.string().trim().min(1).max(200) });

const countSchema = z.int().nonnegative();

type ThinkingLevel = ReturnType<ExtensionAPI["getThinkingLevel"]>;

type HostLevels = ThinkingLevel extends (typeof MODEL_THINKING_LEVELS)[number]
  ? readonly ThinkingLevel[]
  : never;

const thinkingLevels = MODEL_THINKING_LEVELS satisfies HostLevels;

export const summarySchema = z.object({
  durationMs: countSchema,
  finishedAt: countSchema.max(8_640_000_000_000_000),
  bashCalls: countSchema,
  throughput: z
    .object({
      outputTokens: countSchema.positive(),
      durationMs: z.number().positive()
    })
    .optional(),
  models: z
    .array(
      z.object({
        provider: z.string().min(1),
        id: z.string().min(1),
        thinkingLevel: z.enum(thinkingLevels).optional()
      })
    )
    .min(1)
    .optional(),
  milestones: z.array(milestoneSchema.shape.text).min(1).max(maxMilestones).optional(),
  counters: z
    .array(counterSchema.extend({ count: countSchema.positive() }))
    .min(1)
    .max(maxCounters)
    .optional()
});

export type RunSummary = z.infer<typeof summarySchema>;
