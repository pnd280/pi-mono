import type { ExtensionAPI, SessionStats } from "@earendil-works/pi-coding-agent";
import { z } from "zod";

import { JOB_RESULT_MESSAGE, RESULT_MESSAGE } from "./constants.ts";
import { detailsSchema, type JobDetails, type ToolDetails } from "./details.ts";
import { jobText, taskResult, usageDifference } from "./result.ts";

export type ResultMessage = Parameters<ExtensionAPI["sendMessage"]>[0];

export type ResultEvent =
  | { kind: "result"; message: ResultMessage; survivesChange: boolean }
  | { kind: "changed" };

export class ResultSource {
  private listeners = new Set<(event: ResultEvent) => void>();

  constructor(private readonly holding: () => boolean) {}

  holdsRun(): boolean {
    return this.holding();
  }

  subscribe(listener: (event: ResultEvent) => void): () => void {
    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  }

  publish(event: ResultEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}

const lateUsageSchema = z.object({
  provider: z.string(),
  model: z.string(),
  usage: z.object({
    input: z.number(),
    output: z.number(),
    cacheRead: z.number(),
    cacheWrite: z.number(),
    totalTokens: z.number(),
    cost: z.object({
      input: z.number(),
      output: z.number(),
      cacheRead: z.number(),
      cacheWrite: z.number(),
      total: z.number()
    })
  })
});

const resultDetailsSchema = detailsSchema.extend({
  late_usage: lateUsageSchema.optional()
});

export type LateUsage = z.infer<typeof lateUsageSchema>;

export type ModelIdentity = Pick<LateUsage, "provider" | "model">;

export function lateUsage(
  reported: SessionStats | undefined,
  end: SessionStats | undefined,
  model: ModelIdentity | undefined
): LateUsage | undefined {
  if (!reported || !end || !model) return undefined;
  const usage = usageDifference(reported, end);
  if (!usage.totalTokens && !usage.cost.total) return undefined;

  return { provider: model.provider, model: model.model, usage };
}

export function taskResultMessage({
  details,
  text,
  outcome,
  lateUsage: late
}: {
  details: ToolDetails;
  text: string;
  outcome: string;
  lateUsage?: LateUsage;
}): ResultMessage {
  const result = taskResult({
    details,
    body: text,
    summary: `Background task ${outcome}: ${details.description}`
  });

  return {
    customType: RESULT_MESSAGE,
    display: true,
    content: result.content,
    details: { ...result.details, ...(late ? { late_usage: late } : {}) }
  };
}

export function jobResultMessage(
  details: JobDetails & { state: "inactive" },
  output: string,
  stated: boolean
): ResultMessage {
  const body = [
    output.trimEnd(),
    !stated && details.error && `Error: ${details.error}`,
    `Log file: ${details.log_file}`
  ]
    .filter(Boolean)
    .join("\n\n");

  return {
    customType: JOB_RESULT_MESSAGE,
    display: true,
    content: [
      {
        type: "text",
        text: jobText(details, body, `Background job ${details.outcome}: ${details.description}`)
      }
    ],
    details
  };
}

export function lateUsageOf(message: {
  customType: string;
  details?: unknown;
}): LateUsage | undefined {
  if (message.customType !== RESULT_MESSAGE) return undefined;

  return resultDetailsSchema.safeParse(message.details).data?.late_usage;
}
