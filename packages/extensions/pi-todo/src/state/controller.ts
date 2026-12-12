import type { Task, TaskMutationResult, TodoParams, TodoState } from "./model.ts";
import { applyTaskInput, cloneTask, emptyTodoState } from "./reducer.ts";
import { todoStateFromBranch } from "./session-state.ts";

export class TodoController {
  private state: TodoState = emptyTodoState();
  private revision = 0;

  getTodos(): readonly Task[] {
    return this.state.tasks.map(cloneTask);
  }

  getRevision(): number {
    return this.revision;
  }

  apply({ action, ...params }: TodoParams): Pick<TaskMutationResult, "content" | "details"> {
    const result = applyTaskInput(this.state, action, params);
    if (result.state !== this.state) this.revision += 1;
    this.state = result.state;

    return { content: result.content, details: result.details };
  }

  reconstructFromBranch(entries: readonly unknown[]): void {
    this.state = todoStateFromBranch(entries);
    this.revision += 1;
  }
}
