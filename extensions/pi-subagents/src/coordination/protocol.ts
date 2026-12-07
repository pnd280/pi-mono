import { z } from "zod";

import { PROTOCOL_VERSION, RECORD_MAX_BYTES } from "../constants.ts";
import { deliverySchema, detailsSchema } from "../details.ts";
import { taskRecordSchema } from "../tasks/records.ts";

const id = z.string().min(1).max(1024);
const version = z.literal(PROTOCOL_VERSION);
const slot = z.object({ request_id: id, owner: id });
const ERROR_MAX_LENGTH = 4096;
const errorSchema = z.string().max(ERROR_MAX_LENGTH);

export const beginSchema = z.object({
  version,
  task_id: id,
  run_id: id,
  previous_run_id: id.nullable()
});

export const slotReplySchema = slot.extend({
  granted: z.boolean(),
  error: errorSchema.optional()
});

const controlRequestSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("input"),
    task_id: id,
    prompt: z.string().min(1),
    delivery: deliverySchema
  }),
  z.object({ kind: z.literal("abort"), task_id: id, reason: z.string().min(1) }),
  z.object({ kind: z.literal("background"), task_id: id })
]);

export const controlSchema = z.intersection(controlRequestSchema, z.object({ request_id: id }));

export type ControlRequest = z.infer<typeof controlRequestSchema>;

export type SlotReply = z.infer<typeof slotReplySchema>;

export type Control = z.infer<typeof controlSchema>;

export type ChildCommands = {
  begin: z.infer<typeof beginSchema>;
  slot: SlotReply;
  control: Control;
};

export const childMessageSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("begun"),
    version,
    task_id: id,
    run_id: id,
    session_id: id,
    session_file: z.string().min(1),
    marker_id: id,
    leaf_id: id.nullable(),
    interrupted: z.boolean()
  }),
  z.object({ kind: z.literal("begin-failed"), run_id: id, error: errorSchema }),
  z.object({ kind: z.literal("task"), record: taskRecordSchema }),
  slot.extend({ kind: z.literal("slot-request") }),
  slot.extend({ kind: z.literal("slot-release") }),
  z.object({
    kind: z.literal("control-reply"),
    request_id: id,
    details: detailsSchema.optional(),
    record: taskRecordSchema.optional(),
    error: errorSchema.optional()
  })
]);

export type ChildMessage = z.infer<typeof childMessageSchema>;

const MESSAGE_MAX_BYTES = RECORD_MAX_BYTES + 64 * 1024;

export function errorText(error: unknown, fallback: string): string {
  return (error instanceof Error ? error.message : fallback).slice(0, ERROR_MAX_LENGTH);
}

export function encode(value: ChildMessage | ChildCommands[keyof ChildCommands]): string {
  const text = JSON.stringify(value);
  if (Buffer.byteLength(text) > MESSAGE_MAX_BYTES)
    throw new Error("Subagent message exceeds the protocol budget");

  return text;
}

export function decode<T>(schema: z.ZodType<T>, text: string): T | undefined {
  if (Buffer.byteLength(text) > MESSAGE_MAX_BYTES) return undefined;

  try {
    return schema.safeParse(JSON.parse(text)).data;
  } catch {
    return undefined;
  }
}
