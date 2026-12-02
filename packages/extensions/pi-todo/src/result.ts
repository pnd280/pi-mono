import type { TaskStatus } from "./state/model.ts";

export type TodoListFilter = {
  status?: TaskStatus | undefined;
  includeDeleted?: boolean | undefined;
};

export function matchesTodoList(status: TaskStatus, filter: TodoListFilter): boolean {
  const includeDeleted = filter.includeDeleted === true || filter.status === "deleted";

  return (
    (includeDeleted || status !== "deleted") &&
    (filter.status === undefined || status === filter.status)
  );
}
