import type { JsonValue } from "@earendil-works/pi-ai";
import { z } from "zod";

import type { TaskMetadata, TaskMutationParams } from "./model.ts";

export const MAX_LIST_LINES = 200;

export const MAX_LIST_CHARACTERS = 32_768;

export const MAX_TASKS = 1_000;

export const MAX_TASK_DEPTH = 8;

const MAX_DEPENDENCIES = 100;

export const FIELD_LIMITS = {
  subject: { maximum: 200, unit: "characters" },
  description: { maximum: 4_000, unit: "characters" },
  inProgressLabel: { maximum: 200, unit: "characters" },
  owner: { maximum: 200, unit: "characters" },
  blockedBy: { maximum: MAX_DEPENDENCIES, unit: "todo ids" },
  addBlockedBy: { maximum: MAX_DEPENDENCIES, unit: "todo ids" },
  removeBlockedBy: { maximum: MAX_DEPENDENCIES, unit: "todo ids" }
} as const;

type LimitedField = keyof typeof FIELD_LIMITS;

const LIMITED_FIELDS = Object.keys(FIELD_LIMITS).filter((field): field is LimitedField =>
  Object.hasOwn(FIELD_LIMITS, field)
);

export const MAX_METADATA_DEPTH = 8;

const MAX_METADATA_BYTES = 16 * 1_024;

export const MAX_SNAPSHOT_BYTES = 512 * 1_024;

export const MAX_DETAILS_OVERHEAD_BYTES = 64 * 1_024;

export function fieldLimitFailure(
  values: Readonly<Pick<TaskMutationParams, LimitedField>>
): string | undefined {
  for (const field of LIMITED_FIELDS) {
    const { maximum, unit } = FIELD_LIMITS[field];

    if ((values[field]?.length ?? 0) > maximum) {
      return `${field} exceeds ${maximum} ${unit}`;
    }
  }

  return undefined;
}

function isPlainObject(value: unknown): value is object {
  if (typeof value !== "object" || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);

  return prototype === Object.prototype || prototype === null;
}

const jsonMetadataSchema: z.ZodType<TaskMetadata> = z
  .custom<object>(isPlainObject)
  .transform((value) => Object.entries(value))
  .pipe(z.array(z.tuple([z.string(), z.lazy(() => jsonValueSchema)])))
  .transform((entries) => Object.fromEntries<JsonValue>(entries));

const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    jsonMetadataSchema
  ])
);

export function parseTaskMetadata(
  value: unknown
): { success: true; data: TaskMetadata } | { success: false; error: string } {
  if (!isPlainObject(value)) return { success: false, error: "metadata must be JSON-serializable" };
  const limitError = metadataLimitError(value);
  if (limitError !== undefined) return { success: false, error: limitError };
  const parsed = jsonMetadataSchema.safeParse(value);

  return parsed.success
    ? { success: true, data: parsed.data }
    : { success: false, error: "metadata must be JSON-serializable" };
}

export function metadataLimitError(metadata: object): string | undefined {
  if (exceedsDepth(metadata, MAX_METADATA_DEPTH)) {
    return `metadata exceeds maximum depth of ${MAX_METADATA_DEPTH}`;
  }

  if (!serializedValueFitsLimit(metadata, MAX_METADATA_BYTES)) {
    return `metadata exceeds ${MAX_METADATA_BYTES} serialized bytes`;
  }

  return undefined;
}

export function exceedsDepth(value: unknown, maximumDepth: number): boolean {
  const stack: Array<{ value: unknown; depth: number }> = [{ value, depth: 1 }];

  for (let frame = stack.pop(); frame; frame = stack.pop()) {
    if (typeof frame.value !== "object" || frame.value === null) continue;
    if (frame.depth > maximumDepth) return true;

    for (const child of Object.values(frame.value)) {
      stack.push({ value: child, depth: frame.depth + 1 });
    }
  }

  return false;
}

export function serializedValueFitsLimit(value: unknown, maximumBytes: number): boolean {
  return Buffer.byteLength(JSON.stringify(value), "utf8") <= maximumBytes;
}
