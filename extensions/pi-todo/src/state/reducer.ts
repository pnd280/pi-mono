import { compactDisplayText } from "@pi-mono/libs/tui/terminal-text";

import { matchesTodoList } from "../result.ts";
import { presentTaskMetadata, sanitizeTaskDescription } from "../text.ts";
import { deriveTaskHierarchy, isTaskId, type TaskHierarchyEntry } from "./hierarchy.ts";
import {
  MAX_LIST_CHARACTERS,
  MAX_LIST_LINES,
  MAX_SNAPSHOT_BYTES,
  MAX_TASK_DEPTH,
  MAX_TASKS,
  fieldLimitFailure,
  metadataLimitError,
  serializedValueFitsLimit
} from "./limits.ts";
import { jsonMetadataSchema } from "./metadata.ts";
import {
  type Task,
  type TaskAction,
  type TaskDetails,
  type TaskMetadata,
  type TaskInputParams,
  type TaskMutationParams,
  type TaskMutationResult,
  type TaskStatus,
  type TodoState,
  TASK_DETAILS_VERSION
} from "./model.ts";

type TaskCloneSource = Pick<Task, "id" | "subject" | "status"> & {
  [Key in Exclude<keyof Task, "id" | "subject" | "status">]?: Task[Key] | undefined;
};

const VALID_TRANSITIONS = {
  pending: new Set<TaskStatus>(["in_progress", "completed", "deleted"]),
  in_progress: new Set<TaskStatus>(["pending", "completed", "deleted"]),
  completed: new Set<TaskStatus>(["deleted"]),
  deleted: new Set<TaskStatus>()
} satisfies Record<TaskStatus, ReadonlySet<TaskStatus>>;

export function emptyTodoState(): TodoState {
  return { tasks: [], nextId: 1 };
}

export function cloneTask(task: TaskCloneSource): Task {
  const { description, inProgressLabel, parentId, blockedBy, owner, metadata } = task;

  return {
    id: task.id,
    subject: compactDisplayText(task.subject),
    status: task.status,
    ...(description === undefined ? {} : { description: sanitizeTaskDescription(description) }),
    ...(inProgressLabel === undefined
      ? {}
      : { inProgressLabel: compactDisplayText(inProgressLabel) }),
    ...(parentId === undefined ? {} : { parentId }),
    ...(blockedBy === undefined ? {} : { blockedBy: [...new Set(blockedBy)] }),
    ...(owner === undefined ? {} : { owner: compactDisplayText(owner) }),
    ...(metadata === undefined ? {} : { metadata: structuredClone(metadata) })
  };
}

export function hasDependencyCycle(taskList: readonly Task[]): boolean {
  const dependencies = new Map(taskList.map((task) => [task.id, task.blockedBy ?? []]));
  const visitState = new Map<number, "visiting" | "visited">();

  const visit = (taskId: number): boolean => {
    const state = visitState.get(taskId);
    if (state !== undefined) return state === "visiting";
    const blockedBy = dependencies.get(taskId);
    if (blockedBy === undefined) return false;
    visitState.set(taskId, "visiting");
    if (blockedBy.some(visit)) return true;
    visitState.set(taskId, "visited");

    return false;
  };

  return [...dependencies.keys()].some(visit);
}

export function blockedTaskIds(taskList: readonly Task[], id: number): number[] {
  return taskList.filter((task) => task.blockedBy?.includes(id)).map((task) => task.id);
}

function invalidIdError(label: string, ids: readonly number[]): string | undefined {
  const invalid = ids.find((value) => !isTaskId(value));

  return invalid === undefined ? undefined : `${label}: invalid todo id ${invalid}`;
}

function referenceError(state: TodoState, label: string, id: number): string | undefined {
  const task = state.tasks.find((candidate) => candidate.id === id);
  if (!task) return `${label}: #${id} not found`;

  return task.status === "deleted" ? `${label}: #${id} is deleted` : undefined;
}

function references(ids: readonly number[], separator = ", "): string {
  return ids.map((id) => `#${id}`).join(separator);
}

function validHierarchy(tasks: readonly Task[]) {
  const hierarchy = deriveTaskHierarchy(tasks);
  if (!hierarchy) throw new Error("todo hierarchy is invalid");

  return hierarchy;
}

function taskListResultText(taskList: readonly Task[], params: TaskMutationParams): string {
  const visibleEntries = validHierarchy(taskList).entries.filter(({ task }) =>
    matchesTodoList(task.status, params)
  );

  if (visibleEntries.length === 0) return "No todos";

  return boundedListLines(visibleEntries, params.status).join("\n");
}

function boundedListLines(
  entries: readonly TaskHierarchyEntry[],
  statusFilter: TaskStatus | undefined
): string[] {
  const lines: string[] = [];
  let characters = 0;

  for (const entry of entries) {
    if (lines.length >= MAX_LIST_LINES) break;
    const line = renderListEntry(entry, statusFilter);
    const separatorLength = lines.length > 0 ? 1 : 0;
    if (lines.length > 0 && characters + separatorLength + line.length > MAX_LIST_CHARACTERS) break;
    lines.push(line);
    characters += separatorLength + line.length;
  }

  let omitted = entries.length - lines.length;
  if (omitted === 0) return lines;
  const notice = () => `… ${omitted} more todos omitted (narrow with status or get #id)`;

  while (
    lines.length > 1 &&
    (lines.length >= MAX_LIST_LINES || characters + 1 + notice().length > MAX_LIST_CHARACTERS)
  ) {
    characters -= (lines.pop() ?? "").length + 1;
    omitted += 1;
  }

  lines.push(notice());

  return lines;
}

function renderListEntry(entry: TaskHierarchyEntry, statusFilter: TaskStatus | undefined): string {
  const { task } = entry;
  const dependencies =
    task.blockedBy !== undefined && task.blockedBy.length > 0
      ? ` blockedBy: ${references(task.blockedBy, ",")}`
      : "";
  const inProgressLabel =
    task.status === "in_progress" && task.inProgressLabel
      ? ` (${compactDisplayText(task.inProgressLabel)})`
      : "";
  const prefix = statusFilter === undefined ? "  ".repeat(entry.depth - 1) : "";
  const path =
    statusFilter !== undefined && entry.ancestorIds.length > 0
      ? ` path: ${references(entry.ancestorIds, "/")}`
      : "";

  return `${prefix}[${task.status}] #${task.id} ${compactDisplayText(task.subject)}${inProgressLabel}${dependencies}${path}`;
}

function taskDetailResultText(taskList: readonly Task[], task: Task): string {
  const blocks = blockedTaskIds(taskList, task.id);
  const children = (validHierarchy(taskList).childrenByParentId.get(task.id) ?? []).filter(
    (child) => child.status !== "deleted"
  );
  const lines = [`#${task.id} [${task.status}] ${compactDisplayText(task.subject)}`];
  if (task.parentId !== undefined) lines.push(`  parent: #${task.parentId}`);
  if (children.length > 0) lines.push(`  children: ${references(children.map(({ id }) => id))}`);
  if (task.description) lines.push(`  description: ${sanitizeTaskDescription(task.description)}`);

  if (task.inProgressLabel) {
    lines.push(`  inProgressLabel: ${compactDisplayText(task.inProgressLabel)}`);
  }

  if (task.blockedBy !== undefined && task.blockedBy.length > 0) {
    lines.push(`  blockedBy: ${references(task.blockedBy)}`);
  }

  if (blocks.length > 0) lines.push(`  blocks: ${references(blocks)}`);
  if (task.owner) lines.push(`  owner: ${compactDisplayText(task.owner)}`);

  if (task.metadata !== undefined && Object.keys(task.metadata).length > 0) {
    lines.push(`  metadata: ${presentTaskMetadata(task.metadata)}`);
  }

  return lines.join("\n");
}

function textResult(state: TodoState, text: string, error?: string): TaskMutationResult {
  if (!stateFitsCurrentLimits(state)) {
    throw new Error("todo result details cannot be emitted as a valid version 2 snapshot");
  }

  const details: TaskDetails = {
    version: TASK_DETAILS_VERSION,
    tasks: state.tasks.map(cloneTask),
    nextId: state.nextId,
    ...(error === undefined ? {} : { error })
  };

  return { state, details, content: [{ type: "text", text }] };
}

function errorResult(state: TodoState, error: string): TaskMutationResult {
  return textResult(state, `Error: ${error}`, error);
}

function mutationResult(previous: TodoState, next: TodoState, text: string): TaskMutationResult {
  try {
    return textResult(next, text);
  } catch {
    return errorResult(previous, `result snapshot exceeds ${MAX_SNAPSHOT_BYTES} serialized bytes`);
  }
}

export function applyTaskInput(
  state: TodoState,
  action: TaskAction,
  input: TaskInputParams
): TaskMutationResult {
  const { metadata, ...params } = input;
  if (metadata === undefined) return applyTaskMutation(state, action, params);
  const limitError =
    typeof metadata === "object" && metadata !== null ? metadataLimitError(metadata) : undefined;
  const parsed = limitError === undefined ? jsonMetadataSchema.safeParse(metadata) : undefined;

  if (parsed?.success) {
    return applyTaskMutation(state, action, { ...params, metadata: parsed.data });
  }

  return errorResult(state, limitError ?? "metadata must be JSON-serializable");
}

const TEXT_FIELDS = ["subject", "description", "inProgressLabel", "owner"] as const;

function applyTaskMutation(
  state: TodoState,
  action: TaskAction,
  rawParams: TaskMutationParams
): TaskMutationResult {
  const params = { ...rawParams };

  for (const field of TEXT_FIELDS) {
    const value = rawParams[field];
    if (value === undefined) continue;
    params[field] =
      field === "description" ? sanitizeTaskDescription(value) : compactDisplayText(value);
  }

  const ingressFailure = fieldLimitFailure(params);
  if (ingressFailure !== undefined) return errorResult(state, ingressFailure);

  switch (action) {
    case "create":
      return applyCreateTaskMutation(state, params);
    case "update":
      return applyUpdateTaskMutation(state, params);
    case "list":
      return textResult(state, taskListResultText(state.tasks, params));

    case "get": {
      const found = findTask(state, params.id, action);
      if ("error" in found) return errorResult(state, found.error);

      return textResult(state, taskDetailResultText(state.tasks, found.task));
    }

    case "delete":
      return applyDeleteTaskMutation(state, params);
    case "clear":
      return mutationResult(state, emptyTodoState(), `Cleared ${state.tasks.length} todos`);
  }
}

function findTask(
  state: TodoState,
  id: number | undefined,
  action: TaskAction
): { error: string } | { index: number; task: Task } {
  if (id === undefined) return { error: `id required for ${action}` };
  if (!isTaskId(id)) return { error: `invalid todo id ${id}` };
  const index = state.tasks.findIndex((task) => task.id === id);
  const task = state.tasks[index];

  return task ? { index, task } : { error: `#${id} not found` };
}

function applyCreateTaskMutation(state: TodoState, params: TaskMutationParams): TaskMutationResult {
  if (state.tasks.length >= MAX_TASKS) {
    return errorResult(state, `todo limit of ${MAX_TASKS} reached`);
  }

  if (state.nextId >= Number.MAX_SAFE_INTEGER) return errorResult(state, "todo id limit reached");
  const subject = params.subject;
  if (!subject || !subject.trim()) return errorResult(state, "subject required for create");
  const error =
    parentError(state, { id: state.nextId, status: "pending" }, params.parentId) ??
    createDependencyError(state, params.blockedBy);
  if (error !== undefined) return errorResult(state, error);

  const newTask: Task = { id: state.nextId, subject, status: "pending" };
  if (params.parentId !== undefined && params.parentId !== null) newTask.parentId = params.parentId;
  if (params.description) newTask.description = params.description;
  if (params.inProgressLabel) newTask.inProgressLabel = params.inProgressLabel;
  if (params.blockedBy && params.blockedBy.length > 0)
    newTask.blockedBy = [...new Set(params.blockedBy)];
  if (params.owner) newTask.owner = params.owner;
  if (params.metadata) newTask.metadata = structuredClone(params.metadata);

  return mutationResult(
    state,
    { tasks: [...state.tasks.map(cloneTask), newTask], nextId: state.nextId + 1 },
    newTask.parentId === undefined
      ? `Created #${newTask.id}: ${newTask.subject} (pending)`
      : `Created #${newTask.id} under #${newTask.parentId}: ${newTask.subject} (pending)`
  );
}

function createDependencyError(
  state: TodoState,
  blockedBy: readonly number[] | undefined
): string | undefined {
  const ids = blockedBy ?? [];

  return (
    invalidIdError("blockedBy", ids) ??
    ids.map((id) => referenceError(state, "blockedBy", id)).find((error) => error !== undefined)
  );
}

function applyUpdateTaskMutation(state: TodoState, params: TaskMutationParams): TaskMutationResult {
  const found = findTask(state, params.id, "update");
  if ("error" in found) return errorResult(state, found.error);
  const { index, task: current } = found;
  const shapeError = updateShapeError(params);
  if (shapeError !== undefined) return errorResult(state, shapeError);
  const nextStatus = params.status ?? current.status;

  if (nextStatus !== current.status && !VALID_TRANSITIONS[current.status].has(nextStatus)) {
    return errorResult(state, `illegal transition ${current.status} → ${nextStatus}`);
  }

  const invalidParent = parentError(state, current, params.parentId);
  if (invalidParent !== undefined) return errorResult(state, invalidParent);
  const parentId =
    params.parentId === undefined ? current.parentId : (params.parentId ?? undefined);
  const moved = parentId !== current.parentId;

  if (params.status === "deleted") {
    const descendantError = liveDescendantDeletionError(state.tasks, current.id);
    if (descendantError !== undefined) return errorResult(state, descendantError);
  }

  const blockedBy = updatedDependencies(state, current, params);
  if (typeof blockedBy === "string") return errorResult(state, blockedBy);
  const metadata = updatedMetadata(current, params.metadata);
  if (typeof metadata === "string") return errorResult(state, metadata);
  const updated = cloneTask({
    ...current,
    status: nextStatus,
    parentId,
    blockedBy: blockedBy.length > 0 ? blockedBy : undefined,
    metadata: metadata.value
  });

  for (const field of TEXT_FIELDS) {
    const value = params[field];
    if (value !== undefined) updated[field] = value;
  }

  const tasks = state.tasks.map((task, taskIndex) =>
    taskIndex === index ? updated : cloneTask(task)
  );
  const transition = current.status !== nextStatus ? ` (${current.status} → ${nextStatus})` : "";
  const destination = parentId === undefined ? " (detached to root)" : ` (parent: #${parentId})`;

  return mutationResult(
    state,
    {
      tasks: moved ? [...tasks.filter((task) => task.id !== current.id), updated] : tasks,
      nextId: state.nextId
    },
    `Updated #${updated.id}${transition}${moved ? destination : ""}`
  );
}

function updateShapeError(params: TaskMutationParams): string | undefined {
  const mutates =
    ([...TEXT_FIELDS, "status", "parentId", "metadata"] as const).some(
      (field) => params[field] !== undefined
    ) || [params.addBlockedBy, params.removeBlockedBy].some((ids) => (ids?.length ?? 0) > 0);
  if (!mutates) return "update requires at least one mutable field";
  if (params.subject !== undefined && !params.subject.trim()) return "subject must not be empty";

  return params.parentId !== undefined && params.status === "deleted"
    ? "parentId and status deleted must be separate updates"
    : undefined;
}

function parentError(
  state: TodoState,
  current: Pick<Task, "id" | "parentId" | "status">,
  requested: number | null | undefined
): string | undefined {
  if (requested === undefined) return undefined;
  if (current.status === "deleted") return `#${current.id} is deleted and cannot move`;
  const parentId = requested ?? undefined;
  if (parentId !== undefined && !isTaskId(parentId)) return `parentId: invalid todo id ${parentId}`;
  if (parentId === current.parentId) return undefined;
  if (parentId === current.id) return `cannot parent #${current.id} on itself`;
  const hierarchy = deriveTaskHierarchy(state.tasks);
  if (!hierarchy) return "todo hierarchy is invalid";

  const missing = parentId === undefined ? undefined : referenceError(state, "parentId", parentId);
  if (missing !== undefined) return missing;
  const currentDepth = hierarchy.depthById.get(current.id) ?? 0;
  let deepest = currentDepth;

  for (const entry of hierarchy.entries) {
    if (!entry.ancestorIds.includes(current.id)) continue;
    if (entry.task.id === parentId) return "parentId would create a cycle";
    deepest = Math.max(deepest, entry.depth);
  }

  const destinationDepth =
    parentId === undefined ? 1 : (hierarchy.depthById.get(parentId) ?? MAX_TASK_DEPTH + 1) + 1;

  return destinationDepth + deepest - currentDepth > MAX_TASK_DEPTH
    ? `parentId would exceed maximum todo depth of ${MAX_TASK_DEPTH}`
    : undefined;
}

function liveDescendantDeletionError(tasks: readonly Task[], taskId: number): string | undefined {
  const hierarchy = deriveTaskHierarchy(tasks);
  if (!hierarchy) return "todo hierarchy is invalid";
  const liveDescendant = hierarchy.entries.find(
    (entry) => entry.ancestorIds.includes(taskId) && entry.task.status !== "deleted"
  );

  return liveDescendant
    ? `#${taskId} has non-deleted descendant #${liveDescendant.task.id}`
    : undefined;
}

function updatedDependencies(
  state: TodoState,
  current: Task,
  params: TaskMutationParams
): number[] | string {
  const remove = params.removeBlockedBy ?? [];
  const invalidRemoval = invalidIdError("removeBlockedBy", remove);
  if (invalidRemoval !== undefined) return invalidRemoval;
  const nextBlockedBy = (current.blockedBy ?? []).filter((id) => !remove.includes(id));
  const add = params.addBlockedBy ?? [];
  if (add.length === 0) return nextBlockedBy;
  const invalidAddition = invalidIdError("addBlockedBy", add);
  if (invalidAddition !== undefined) return invalidAddition;

  for (const dependency of add) {
    if (dependency === current.id) return `cannot block #${current.id} on itself`;
    const missing = referenceError(state, "addBlockedBy", dependency);
    if (missing !== undefined) return missing;
    if (!nextBlockedBy.includes(dependency)) nextBlockedBy.push(dependency);
  }

  const mergedFailure = fieldLimitFailure({ blockedBy: nextBlockedBy });
  if (mergedFailure !== undefined) return mergedFailure;

  return hasDependencyCycle(
    state.tasks.map((task) =>
      task.id === current.id ? { ...task, blockedBy: nextBlockedBy } : task
    )
  )
    ? "addBlockedBy would create a cycle in the blockedBy graph"
    : nextBlockedBy;
}

function updatedMetadata(
  current: Task,
  update: TaskMetadata | undefined
): { value: TaskMetadata | undefined } | string {
  if (update === undefined) return { value: current.metadata };
  const merged = new Map(Object.entries(current.metadata ?? {}));

  for (const [key, value] of Object.entries(update)) {
    if (value === null) merged.delete(key);
    else merged.set(key, value);
  }

  const metadata = Object.fromEntries(merged);

  return (
    metadataLimitError(metadata) ?? {
      value: Object.keys(metadata).length > 0 ? metadata : undefined
    }
  );
}

function applyDeleteTaskMutation(state: TodoState, params: TaskMutationParams): TaskMutationResult {
  const found = findTask(state, params.id, "delete");
  if ("error" in found) return errorResult(state, found.error);
  const { index, task: current } = found;
  if (current.status === "deleted") return errorResult(state, `#${current.id} is already deleted`);
  const descendantError = liveDescendantDeletionError(state.tasks, current.id);
  if (descendantError !== undefined) return errorResult(state, descendantError);
  const updated: Task = { ...cloneTask(current), status: "deleted" };

  return mutationResult(
    state,
    {
      tasks: state.tasks.map((task, taskIndex) =>
        taskIndex === index ? updated : cloneTask(task)
      ),
      nextId: state.nextId
    },
    `Deleted #${updated.id}: ${updated.subject}`
  );
}

export function stateFitsCurrentLimits(state: TodoState): boolean {
  return (
    state.tasks.every(
      (task) =>
        fieldLimitFailure(task) === undefined &&
        (task.metadata === undefined || metadataLimitError(task.metadata) === undefined)
    ) && serializedValueFitsLimit({ tasks: state.tasks, nextId: state.nextId }, MAX_SNAPSHOT_BYTES)
  );
}
