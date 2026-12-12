import { z } from "zod";

import { todoDetailsSchema, todoTaskSchema } from "../contract.ts";
import { deriveTaskHierarchy } from "./hierarchy.ts";
import {
  MAX_DETAILS_OVERHEAD_BYTES,
  MAX_METADATA_DEPTH,
  MAX_SNAPSHOT_BYTES,
  MAX_TASKS,
  exceedsDepth,
  fieldLimitFailure,
  metadataLimitError,
  serializedValueFitsLimit
} from "./limits.ts";
import { jsonMetadataSchema } from "./metadata.ts";
import { TASK_DETAILS_VERSION, type TodoState } from "./model.ts";
import { cloneTask, emptyTodoState, hasDependencyCycle } from "./reducer.ts";

const snapshotSchema = todoDetailsSchema.extend({
  tasks: z.array(todoTaskSchema.extend({ metadata: jsonMetadataSchema.optional() })).max(MAX_TASKS)
});
const versionEnvelopeSchema = z.object({ version: z.literal(TASK_DETAILS_VERSION) });
const todoSnapshotEntrySchema = z.object({
  type: z.literal("message"),
  message: z.object({
    role: z.literal("toolResult"),
    toolName: z.literal("todo"),
    isError: z.literal(false).optional(),
    details: z.unknown().optional()
  })
});

export function todoStateFromBranch(entries: readonly unknown[]): TodoState {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const parsed = todoSnapshotEntrySchema.safeParse(entries[index]);
    const snapshot = parsed.success
      ? parseTodoStateSnapshot(parsed.data.message.details)
      : undefined;
    if (snapshot !== undefined) return snapshot;
  }

  return emptyTodoState();
}

export function parseTodoStateSnapshot(value: unknown): TodoState | undefined {
  if (!versionEnvelopeSchema.safeParse(value).success) return undefined;
  if (exceedsDepth(value, MAX_METADATA_DEPTH + 3)) return undefined;
  if (!serializedValueFitsLimit(value, MAX_SNAPSHOT_BYTES + MAX_DETAILS_OVERHEAD_BYTES))
    return undefined;
  const parsed = snapshotSchema.safeParse(value);
  if (!parsed.success) return undefined;
  const state: TodoState = { tasks: parsed.data.tasks.map(cloneTask), nextId: parsed.data.nextId };

  return fitsLimits(state) && isSemanticallyValidSnapshot(state) ? state : undefined;
}

function fitsLimits(state: TodoState): boolean {
  return (
    state.tasks.every(
      (task) =>
        fieldLimitFailure(task) === undefined &&
        (task.metadata === undefined || metadataLimitError(task.metadata) === undefined)
    ) && serializedValueFitsLimit(state, MAX_SNAPSHOT_BYTES)
  );
}

function isSemanticallyValidSnapshot(state: TodoState): boolean {
  const hierarchy = deriveTaskHierarchy(state.tasks);
  if (!hierarchy) return false;

  for (const task of state.tasks) {
    if (task.id >= state.nextId || !task.subject.trim()) return false;

    for (const dependency of task.blockedBy ?? []) {
      if (dependency === task.id || !hierarchy.tasksById.has(dependency)) return false;
    }
  }

  return !hasDependencyCycle(state.tasks);
}
