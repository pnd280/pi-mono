import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { notice } from "@pi-mono/libs/notices";
import { registerWorkingMessage } from "@pi-mono/libs/working-message";

import {
  getTodosArgumentCompletions,
  runTodosCommand,
  TodosCustomViewHost,
  todosArgumentAutocompleteProvider
} from "./commands.ts";
import { loadTodoConfig } from "./config.ts";
import { type Runtime, shouldActivate } from "./runtime.ts";
import { TodoController } from "./state/controller.ts";
import { createTodoTool } from "./tool.ts";
import { TodoWidget } from "./ui/todo-widget.ts";

export default function piTodo(
  pi: ExtensionAPI,
  runtime: Runtime = {
    argv: process.argv,
    stdinIsTTY: process.stdin.isTTY,
    stdoutIsTTY: process.stdout.isTTY,
    title: process.title
  }
): void {
  if (!shouldActivate(runtime)) return;
  const activity = registerWorkingMessage(pi, {
    id: "pi-todo.activity",
    label: "Activity",
    contributor: "pi-todo"
  });
  const controller = new TodoController();
  const widget = new TodoWidget(controller);
  const views = new TodosCustomViewHost(controller, widget);
  pi.registerTool(createTodoTool(controller));
  pi.registerCommand("todos", {
    description: "Review todos or control the above-editor todo widget",
    getArgumentCompletions: getTodosArgumentCompletions,
    handler: (args, ctx) => runTodosCommand(args, ctx, views, widget)
  });
  pi.on("session_start", (_event, ctx) => {
    const config = loadTodoConfig(ctx.cwd, { projectTrusted: ctx.isProjectTrusted() });
    for (const warning of config.warnings) notice(ctx, `pi-todo: ${warning}`, "warning");

    controller.reconstructFromBranch(ctx.sessionManager.getBranch());
    ctx.ui.addAutocompleteProvider(todosArgumentAutocompleteProvider);
    views.start();
    widget.setUICtx({
      setWidget: (key, content, options) => ctx.ui.setWidget(key, content, options),
      setActivity: (text) => activity.setText(text)
    });
    widget.setCollapsed(config.collapseWidgetByDefault);
  });

  const replay = (_event: unknown, ctx: ExtensionContext) => {
    controller.reconstructFromBranch(ctx.sessionManager.getBranch());
    widget.update();
  };

  pi.on("session_compact", replay);
  pi.on("session_tree", replay);
  pi.on("session_shutdown", () => {
    views.shutdown();
    widget.dispose();
  });
  pi.on("tool_execution_end", (event) => {
    if (event.toolName === "todo" && !event.isError) widget.update();
  });
}
