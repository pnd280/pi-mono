import { z } from "zod";

import type { ChangeUnavailableReason } from "../contracts.ts";
import { isChangeUnavailableReason, PATCH_BYTES } from "../diff.ts";

export const CALL_TYPE = "pi-tool-display.call";

export const MAX_RECORD_BYTES = 160 * 1024;

const idSchema = z.string().min(1).max(1024);

const patchSchema = z.string().refine((patch) => Buffer.byteLength(patch) <= PATCH_BYTES);

const lineCountSchema = z.int().min(0);

const nestedKeySchema = z
  .string()
  .max(1024)
  .regex(/^[1-9]\d*(?:\/[1-9]\d*)*$/);

const nestedChangeSchema = z.object({
  path: z.string().min(1).max(4096).optional(),
  created: z.literal(true).optional(),
  lines: z.tuple([lineCountSchema, lineCountSchema]).optional(),
  applied: z.literal(true).optional()
});

export type NestedChangeRecord = z.infer<typeof nestedChangeSchema>;

const callRecordSchema = z.object({
  entry: idSchema,
  toolCallId: idSchema,
  cancelled: z.literal(true).optional(),
  operation: z.literal(true).optional(),
  outcome: z.literal("failure").optional(),
  exitCode: z.int().nullable().optional(),
  timedOut: z.literal(true).optional(),
  applied: z.literal(true).optional(),
  change: z
    .union([
      z.object({
        kind: z.literal("creation"),
        patch: patchSchema.optional(),
        unavailable: z.undefined().optional()
      }),
      z.object({
        kind: z.literal("modification"),
        patch: patchSchema,
        unavailable: z.undefined().optional()
      }),
      z.object({
        kind: z.enum(["creation", "modification"]),
        patch: z.undefined().optional(),
        unavailable: z.custom<ChangeUnavailableReason>(isChangeUnavailableReason)
      })
    ])
    .optional(),
  nested: z.record(nestedKeySchema, nestedChangeSchema).optional()
});

export type CallRecord = z.infer<typeof callRecordSchema>;

function bounded(value: unknown): boolean {
  return Buffer.byteLength(JSON.stringify(value)) <= MAX_RECORD_BYTES;
}

export function parseCallRecord(value: unknown): CallRecord | undefined {
  const parsed = callRecordSchema.safeParse(value);

  return parsed.success && bounded(value) ? parsed.data : undefined;
}
