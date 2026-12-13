import { formatTokenUsage } from "@pi-mono/libs/tui/token-count";
import { MODEL_THINKING_LEVELS } from "@pi-mono/utils/thinking-levels";
import { z } from "zod";

import { launchArgsSchema } from "./tasks/tool-schema.ts";

export const RESULT_MESSAGE = "pi-subagents.result";

export const JOB_RESULT_MESSAGE = "pi-subagents.job-result";

export const OPEN_EVENT = "pi-subagents:open";

export const usageSchema = z.object({
  input: z.number(),
  output: z.number(),
  cache_read: z.number(),
  cache_write: z.number(),
  cost: z.number()
});

export const deliverySchema = z.enum(["follow_up", "steer"]);

export const idSchema = z.string().min(1).max(1024);

export const detailsSchema = z.object({
  task_id: z.string().optional(),
  binding_id: idSchema,
  description: z.string(),
  model: z.string(),
  thinking: z.string(),
  launch_args: z.array(z.string()).optional(),
  background: z.boolean(),
  delivery: deliverySchema,
  state: z.enum(["queued", "running", "completed", "failed", "cancelled"]),
  started_at: z.number(),
  ended_at: z.number().nullable(),
  activity: z.string(),
  returned: z.enum(["background", "input"]).optional(),
  error: z.string().optional(),
  usage: usageSchema
});

export type ToolDetails = z.infer<typeof detailsSchema>;

export function usageText({ usage }: ToolDetails): string {
  return formatTokenUsage({ input: usage.input, output: usage.output, cost: usage.cost }).join(
    "\u00a0"
  );
}

// oxlint-disable-next-line no-control-regex
const HIDDEN = /[\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g;

export function launchArgItems(args: readonly string[]): string[] {
  return args.map((arg, index) => {
    const json = JSON.stringify(arg).replace(
      HIDDEN,
      (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`
    );

    return `${index ? "" : "["}${json}${index === args.length - 1 ? "]" : ","}`;
  });
}

export const jobOutcomeSchema = z.enum(["completed", "failed", "cancelled"]);

export const jobEntrySchema = z.object({
  job_id: idSchema,
  description: z.string(),
  command: z.string(),
  log_file: z.string().min(1),
  started_at: z.number()
});

const inactiveJobSchema = jobEntrySchema.extend({
  state: z.literal("inactive"),
  outcome: jobOutcomeSchema,
  exit_code: z.number().nullable(),
  ended_at: z.number().nullable(),
  error: z.string().optional()
});

const activeJobSchema = jobEntrySchema.extend({
  state: z.literal("active"),
  exit_code: z.null(),
  ended_at: z.null()
});

export type JobRecord = z.infer<typeof activeJobSchema> | z.infer<typeof inactiveJobSchema>;

export const inactiveJobDetailsSchema = inactiveJobSchema.extend({ binding_id: idSchema });

export const jobDetailsSchema = z.discriminatedUnion("state", [
  activeJobSchema.extend({ binding_id: idSchema }),
  inactiveJobDetailsSchema
]);

export type JobDetails = z.infer<typeof jobDetailsSchema>;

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

export type ToolInput = z.infer<typeof toolInputSchema>;

export const abortInputSchema = z.strictObject({
  task_id: z.string().min(1).describe("The full ID of an active task you own.")
});

export type AbortInput = z.infer<typeof abortInputSchema>;

export const jobInputSchema = z.strictObject({
  command: z.string().min(1).describe("The shell command to run in the background."),
  description: z.string().min(1).describe("A short label for the job."),
  timeout: z
    .number()
    .refine(
      (value) => value > 0 && value <= 2_147_483,
      "timeout must be more than 0 and at most 2147483 seconds"
    )
    .optional()
    .describe("Timeout in seconds (optional, no default timeout)."),
  hold_run: z
    .boolean()
    .optional()
    .describe(
      "Set true when you need the result before you finish: your run then waits for the job to exit, and its result arrives automatically. Only for a command that exits by itself, never for a server or a watcher (optional, default false)."
    )
});

export type JobInput = z.infer<typeof jobInputSchema>;

export const jobAbortInputSchema = z.strictObject({
  job_id: z.string().min(1).describe("The ID of an active job that you started.")
});

export type JobAbortInput = z.infer<typeof jobAbortInputSchema>;
