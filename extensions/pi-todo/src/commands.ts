import type { ExtensionCommandContext, ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import type { AutocompleteProvider } from "@earendil-works/pi-tui";
import { lazyImport } from "@pi-mono/libs/lazy-import";
import { browserLayout } from "@pi-mono/libs/tui/components/browser/layout";

import type { TodoController } from "./state/controller.ts";
import type { TodoWidget } from "./ui/todo-widget.ts";

const loadBrowserModules = lazyImport(() =>
  Promise.all([import("@pi-mono/libs/tui/responsive-custom-ui"), import("./ui/todos-view.ts")])
);

const actions = ["collapse", "expand", "toggle"] as const;

type TodosCommandContext = Pick<ExtensionCommandContext, "signal"> & {
  ui: Pick<ExtensionUIContext, "custom" | "notify">;
};

export function getTodosArgumentCompletions(prefix: string) {
  if ((actions as readonly string[]).includes(prefix.trim())) return null;
  const normalized = prefix.trimStart().toLowerCase();
  const matches = actions
    .filter((action) => action.startsWith(normalized))
    .map((value) => ({
      value,
      label: value,
      description: `${value} the above-editor todo widget`
    }));

  return matches.length ? matches : null;
}

export function todosArgumentAutocompleteProvider(
  current: AutocompleteProvider
): AutocompleteProvider {
  const owns = (lines: string[], line: number, col: number) =>
    (lines[line] ?? "").slice(0, col).trimStart().startsWith("/todos ");

  return {
    ...(current.triggerCharacters === undefined
      ? {}
      : { triggerCharacters: current.triggerCharacters }),
    getSuggestions: (lines, line, col, options) =>
      current.getSuggestions(
        lines,
        line,
        col,
        options.force && owns(lines, line, col) ? { ...options, force: false } : options
      ),
    applyCompletion: (...args) => current.applyCompletion(...args),
    shouldTriggerFileCompletion: (lines, line, col) =>
      owns(lines, line, col) || (current.shouldTriggerFileCompletion?.(lines, line, col) ?? true)
  };
}

export class TodosCustomViewHost {
  private session = new AbortController();
  constructor(
    private readonly controller: Pick<TodoController, "getTodos">,
    private readonly widget: Pick<TodoWidget, "suppress">
  ) {}
  start(): void {
    this.shutdown();
    this.session = new AbortController();
  }
  shutdown(): void {
    this.session.abort();
  }

  async show(ctx: TodosCommandContext): Promise<void> {
    const signal = ctx.signal
      ? AbortSignal.any([ctx.signal, this.session.signal])
      : this.session.signal;
    const ui = ctx.ui;
    const [{ openResponsiveCustomUI }, { TodosView }] = await loadBrowserModules();
    if (signal.aborted) return;
    const suppression = this.widget.suppress();

    try {
      await openResponsiveCustomUI({
        ui,
        signal,
        useOverlay: (tui) => tui.mode !== "fullscreen" && browserLayout(tui.terminal.rows).overlay,
        overlayOptions: { width: "100%", anchor: "center" },
        create: (tui, theme, keybindings, done) =>
          new TodosView({ tasks: this.controller.getTodos(), tui, theme, keybindings, done })
      });
    } finally {
      suppression.release();
    }
  }
}

export async function runTodosCommand(
  args: string,
  ctx: TodosCommandContext,
  views: TodosCustomViewHost,
  widget: Pick<TodoWidget, "canCollapse" | "toggleCollapsed" | "setCollapsed">
): Promise<void> {
  const command = args.trim();
  if ((actions as readonly string[]).includes(command)) {
    if (!widget.canCollapse()) {
      ctx.ui.notify("Todo widget collapse is only available in fullscreen mode", "error");

      return;
    }

    const collapsed =
      command === "toggle" ? widget.toggleCollapsed() : widget.setCollapsed(command === "collapse");
    ctx.ui.notify(collapsed ? "Todo widget collapsed" : "Todo widget expanded");
  } else if (command) ctx.ui.notify("Usage: /todos [collapse|expand|toggle]", "error");
  else await views.show(ctx);
}
