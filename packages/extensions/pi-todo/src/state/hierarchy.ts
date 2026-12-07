import { MAX_TASK_DEPTH } from "./limits.ts";
import type { Task } from "./model.ts";

export type TaskHierarchyEntry = {
  task: Task;
  depth: number;
  ancestorIds: readonly number[];
};

export type TaskTreeEntry = TaskHierarchyEntry & {
  ancestorHasFollowingSibling: readonly boolean[];
  isLastSibling: boolean;
};

export function deriveTaskHierarchy(tasks: readonly Task[]) {
  const tasksById = new Map(tasks.map((task) => [task.id, task]));
  if (tasksById.size !== tasks.length) return undefined;
  const childrenByParentId = new Map<number | null, Task[]>();

  for (const task of tasks) {
    const { parentId } = task;
    if (parentId !== undefined && (parentId === task.id || !tasksById.has(parentId)))
      return undefined;
    const siblings = childrenByParentId.get(parentId ?? null) ?? [];
    siblings.push(task);
    childrenByParentId.set(parentId ?? null, siblings);
  }

  const entries: TaskHierarchyEntry[] = [];
  const depthById = new Map<number, number>();
  const stack: (TaskHierarchyEntry & { hasDeletedAncestor: boolean })[] = (
    childrenByParentId.get(null) ?? []
  )
    .map((task) => ({ task, depth: 1, ancestorIds: [], hasDeletedAncestor: false }))
    .reverse();

  for (let frame = stack.pop(); frame; frame = stack.pop()) {
    const { task, depth, ancestorIds, hasDeletedAncestor } = frame;
    if (depth > MAX_TASK_DEPTH || (hasDeletedAncestor && task.status !== "deleted"))
      return undefined;
    depthById.set(task.id, depth);
    entries.push({ task, depth, ancestorIds });
    const childFrame = {
      depth: depth + 1,
      ancestorIds: [...ancestorIds, task.id],
      hasDeletedAncestor: hasDeletedAncestor || task.status === "deleted"
    };
    const children = childrenByParentId.get(task.id) ?? [];
    for (const child of [...children].reverse()) stack.push({ ...childFrame, task: child });
  }

  return depthById.size === tasks.length
    ? { tasksById, childrenByParentId, entries, depthById }
    : undefined;
}

export function projectTaskTreeEntries(
  entries: readonly TaskHierarchyEntry[],
  options: { hasTrailingRoot?: boolean } = {}
): readonly TaskTreeEntry[] {
  const tasksById = new Map(entries.map((entry) => [entry.task.id, entry.task]));
  const lastSiblingIdByParent = new Map(
    entries.map((entry) => [entry.task.parentId ?? null, entry.task.id])
  );

  const hasFollowingSibling = (task: Task): boolean =>
    (task.parentId === undefined && options.hasTrailingRoot === true) ||
    lastSiblingIdByParent.get(task.parentId ?? null) !== task.id;

  return entries.map((entry) => ({
    ...entry,
    ancestorHasFollowingSibling: entry.ancestorIds.map((ancestorId) => {
      const ancestor = tasksById.get(ancestorId);

      return ancestor !== undefined && hasFollowingSibling(ancestor);
    }),
    isLastSibling: !hasFollowingSibling(entry.task)
  }));
}

export function isTaskId(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}
