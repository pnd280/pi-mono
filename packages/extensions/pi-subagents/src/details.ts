import { z } from "zod";

export const usageSchema = z.object({
  input: z.number(),
  output: z.number(),
  cache_read: z.number(),
  cache_write: z.number(),
  cost: z.number()
});

export const deliverySchema = z.enum(["follow_up", "steer"]);

export const detailsSchema = z.object({
  task_id: z.string().optional(),
  binding_id: z.string().optional(),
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

export const idSchema = z.string().min(1).max(1024);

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
