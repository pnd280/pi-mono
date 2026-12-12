import {
  compactDisplayText,
  displayText,
  sliceTerminalText,
  styledOutput
} from "@pi-mono/libs/tui/terminal-text";
import { z } from "zod";

import { FIELD_LIMITS, MAX_TASKS } from "./state/limits.ts";
import {
  TASK_ACTIONS,
  TASK_DETAILS_VERSION,
  TASK_STATUSES,
  type Task,
  type TaskMetadata,
  type TaskStatus
} from "./state/model.ts";

const ids = (field: "blockedBy" | "addBlockedBy" | "removeBlockedBy", description: string) =>
  z.array(z.number()).max(FIELD_LIMITS[field].maximum).describe(description);

const optionalFields = z
  .object({
    subject: z.string().max(FIELD_LIMITS.subject.maximum).describe("Todo subject line"),
    description: z
      .string()
      .max(FIELD_LIMITS.description.maximum)
      .describe("Long-form todo description"),
    inProgressLabel: z
      .string()
      .max(FIELD_LIMITS.inProgressLabel.maximum)
      .describe(
        "Present-continuous activity label shown while status is in_progress (e.g. 'writing tests')"
      ),
    status: z.enum(TASK_STATUSES).describe("Target status (update) or list filter (list)"),
    parentId: z
      .int()
      .min(1)
      .nullable()
      .describe(
        "Parent todo ID. On create, omit or use null for a root. On update, omit to keep the parent, provide an ID to reparent, or use null to detach."
      ),
    blockedBy: ids("blockedBy", "Initial blockedBy IDs (create only)"),
    addBlockedBy: ids("addBlockedBy", "Todo IDs to add to blockedBy (update only)"),
    removeBlockedBy: ids("removeBlockedBy", "Todo IDs to remove from blockedBy (update only)"),
    owner: z.string().max(FIELD_LIMITS.owner.maximum).describe("Agent/owner assigned to this todo"),
    metadata: z
      .record(z.string(), z.unknown())
      .describe("Arbitrary metadata; pass null value for a key to delete that key on update"),
    id: z.number().describe("Todo ID"),
    includeDeleted: z
      .boolean()
      .describe(
        "If true, list action returns deleted (tombstoned) todos as well. Default: false, or true when status is deleted."
      )
  })
  .partial();

export const todoParamsSchema = z.strictObject({
  action: z.enum(TASK_ACTIONS),
  ...optionalFields.shape
});

const taskIdSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

export const todoTaskSchema = z.object({
  id: taskIdSchema,
  subject: z.string(),
  description: z.string().optional(),
  inProgressLabel: z.string().optional(),
  status: z.enum(TASK_STATUSES),
  blockedBy: z.array(taskIdSchema).optional(),
  owner: z.string().optional(),
  parentId: taskIdSchema.optional()
});

export const todoDetailsSchema = z.object({
  version: z.literal(TASK_DETAILS_VERSION),
  tasks: z.array(todoTaskSchema).max(MAX_TASKS),
  nextId: taskIdSchema,
  error: z.string().optional()
});

export const TASK_STATUS_TEXT = {
  pending: "pending",
  in_progress: "in progress",
  completed: "completed",
  deleted: "deleted"
} satisfies Record<TaskStatus, string>;

export function matchesTodoList(
  status: TaskStatus,
  filter: { status?: TaskStatus | undefined; includeDeleted?: boolean | undefined }
): boolean {
  const includeDeleted = filter.includeDeleted === true || filter.status === "deleted";

  return (
    (includeDeleted || status !== "deleted") &&
    (filter.status === undefined || status === filter.status)
  );
}

export function sanitizeTaskDescription(text: string): string {
  return displayText(styledOutput(text.replaceAll("\t", "  ")));
}

function excerpt(text: string, maximum: number): string {
  const points = Array.from(text);

  if (points.length <= maximum) return text;
  const end = points.slice(0, maximum - 1).join("").length;

  return sliceTerminalText(text, 0, end).text + "…";
}

export function presentCompactTaskText(text: string): string {
  return excerpt(compactDisplayText(text).trim(), 200);
}

export function formatTodosSummary(tasks: readonly Pick<Task, "status">[]): string {
  const visible = tasks.filter((task) => task.status !== "deleted");
  if (!visible.length)
    return tasks.length ? `${tasks.length} deleted · no active todos` : "No todos";
  const completed = visible.filter((task) => task.status === "completed").length;
  const inProgress = visible.filter((task) => task.status === "in_progress").length;
  const pending = visible.filter((task) => task.status === "pending").length;
  const header: string[] = [];
  if (completed > 0) header.push(`${completed}/${visible.length} completed`);
  if (inProgress > 0) header.push(`${inProgress} ${TASK_STATUS_TEXT.in_progress}`);
  if (pending > 0) header.push(`${pending} ${TASK_STATUS_TEXT.pending}`);

  return header.join(" · ");
}

export function presentTaskMetadata(metadata: TaskMetadata): string {
  const json = JSON.stringify(metadata).replace(
    /[\x7f-\x9f]/g,
    (control) => `\\u${control.charCodeAt(0).toString(16).padStart(4, "0")}`
  );

  return excerpt(json, 4000);
}
