// pi-tool-display imports this module (`pi-todo/result`) for todo cards; keep it free of runtime host imports.

import type { TaskStatus } from "./state/model.ts";

export type TodoListFilter = {
  status?: TaskStatus | undefined;
  includeDeleted?: boolean | undefined;
};

/** Whether `list` shows a todo with this status: deleted todos only when requested, by flag or status filter. */
export function matchesTodoList(status: TaskStatus, filter: TodoListFilter): boolean {
  const includeDeleted = filter.includeDeleted === true || filter.status === "deleted";

  return (
    (includeDeleted || status !== "deleted") &&
    (filter.status === undefined || status === filter.status)
  );
}
