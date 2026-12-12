import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { codemodeNoticeHook } from "@pi-mono/libs/codemode-notice";
import { toToolSchema } from "@pi-mono/libs/tool-schema";

import { todoParamsSchema } from "./contract.ts";
import type { TodoController } from "./state/controller.ts";
import type { TaskDetails } from "./state/model.ts";

const TodoParamsSchema = toToolSchema(todoParamsSchema);

const description = "Manage a todo hierarchy.";

export function createTodoTool(controller: TodoController) {
  return {
    name: "todo",
    exposure: "model-only",
    label: "Todos",
    description,
    promptGuidelines: [
      "Use todo for multi-step or user-listed work; skip trivial work and chat-only requests.",
      "With todo, mark work in_progress before starting and completed immediately after finishing."
    ],
    executionMode: "sequential",
    parameters: TodoParamsSchema,
    prepareLoadout: codemodeNoticeHook("todo", description),
    async execute(_id, raw) {
      return controller.apply(raw);
    }
  } satisfies ToolDefinition<typeof TodoParamsSchema, TaskDetails>;
}
