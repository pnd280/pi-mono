import type { ExtensionWidgetOptions } from "@earendil-works/pi-coding-agent";
import { type Component, type TUI, type TuiMode, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { TUI_GLYPHS } from "@pi-mono/libs/tui/glyphs";
import { clipToWidth } from "@pi-mono/libs/tui/text-budget";

import type { TodoController } from "../state/controller.ts";
import {
  deriveTaskHierarchy,
  projectTaskTreeEntries,
  type TaskHierarchyEntry
} from "../state/hierarchy.ts";
import type { Task, TaskStatus } from "../state/model.ts";
import { presentCompactTaskText } from "../text.ts";
import {
  formatTaskLine,
  TASK_STATUS_COLOR,
  TODO_TREE_GLYPH,
  type TaskTheme
} from "./task-presentation.ts";

const WIDGET_KEY = "pi-todo";

const MAX_WIDGET_LINES = 12;

export type TodoWidgetFactory = (
  tui: Pick<TUI, "requestRender" | "mode">,
  theme: TaskTheme
) => Component;

export type TodoWidgetUI = {
  setWidget(
    key: string,
    content: TodoWidgetFactory | undefined,
    options?: ExtensionWidgetOptions
  ): void;
  setActivity(text?: string): void;
};

export class TodoWidget {
  private tui: Parameters<TodoWidgetFactory>[0] | undefined;
  private uiCtx: TodoWidgetUI | undefined;
  private widgetRegistered = false;
  private collapsed = false;
  private tuiMode: TuiMode | undefined;
  private live = false;
  private generation = 0;
  private registrationEpoch = 0;
  private presentation:
    | { revision: number; snapshot: ReturnType<typeof prepareTodoPresentation> }
    | undefined;
  private readonly suppressions = new Set<symbol>();

  constructor(private readonly controller: Pick<TodoController, "getTodos" | "getRevision">) {}

  setUICtx(ctx: TodoWidgetUI): void {
    if (ctx === this.uiCtx && this.live) return;

    this.clearRegisteredWidget();
    this.uiCtx?.setActivity();
    this.uiCtx = ctx;
    this.live = true;
    this.generation += 1;
    this.presentation = undefined;
    this.tuiMode = undefined;
    this.suppressions.clear();
  }

  canCollapse(): boolean {
    if (!this.widgetRegistered) this.probeMode();

    return this.tuiMode === "fullscreen";
  }

  setCollapsed(collapsed: boolean): boolean {
    this.collapsed = collapsed;
    this.update();

    return this.collapsed;
  }

  toggleCollapsed(): boolean {
    return this.setCollapsed(!this.collapsed);
  }

  update(): void {
    if (!this.live || !this.uiCtx) return;

    const { snapshot } = this.refreshPresentation();
    if (this.suppressions.size > 0) this.probeMode();
    this.syncWorkingMessage();

    if (!snapshot || this.suppressions.size > 0) {
      this.clearRegisteredWidget();

      return;
    }

    if (!this.widgetRegistered) {
      const registrationEpoch = ++this.registrationEpoch;
      this.widgetRegistered = true;
      this.uiCtx.setWidget(
        WIDGET_KEY,
        (tui, theme) => {
          const isCurrent = () =>
            this.live && this.widgetRegistered && registrationEpoch === this.registrationEpoch;

          if (isCurrent()) {
            this.tui = tui;
            this.observeMode(tui.mode);
          }

          let cache: { key: string; lines: string[] } | undefined;

          return {
            render: (width: number) => {
              const { revision, snapshot } = this.refreshPresentation();
              if (isCurrent()) this.observeMode(tui.mode);
              const collapsed = this.collapsed && tui.mode === "fullscreen";
              const key = `${revision}|${collapsed}|${width}`;

              if (cache?.key !== key) {
                cache = {
                  key,
                  lines: snapshot?.render(theme, width, { collapsed }) ?? []
                };
              }

              return cache.lines;
            },
            handleMouse: (event: TuiMouseEvent) => {
              if (
                event.type !== "click" ||
                event.button !== "left" ||
                tui.mode !== "fullscreen" ||
                !isCurrent()
              ) {
                return undefined;
              }

              this.toggleCollapsed();

              return { handled: true };
            },
            invalidate: () => {
              cache = undefined;
              if (isCurrent()) this.observeMode(tui.mode);
            }
          } satisfies Component;
        },
        { placement: "aboveEditor" }
      );

      return;
    }

    this.tui?.requestRender();
  }

  suppress(): { release(): void } {
    const token = Symbol("todo-widget-suppression");
    const generation = this.generation;
    this.suppressions.add(token);
    this.clearRegisteredWidget();

    return {
      release: () => {
        if (generation !== this.generation || !this.suppressions.delete(token)) return;
        if (this.suppressions.size === 0 && this.live) this.update();
      }
    };
  }

  dispose(): void {
    this.live = false;
    this.generation += 1;
    this.suppressions.clear();
    this.clearRegisteredWidget();
    this.uiCtx?.setActivity();
    this.uiCtx = undefined;
  }

  private clearRegisteredWidget(): void {
    this.registrationEpoch += 1;
    if (this.widgetRegistered && this.uiCtx) this.uiCtx.setWidget(WIDGET_KEY, undefined);
    this.widgetRegistered = false;
    this.tui = undefined;
  }

  private refreshPresentation() {
    const revision = this.controller.getRevision();

    if (this.presentation?.revision !== revision) {
      this.presentation = {
        revision,
        snapshot: prepareTodoPresentation(this.controller.getTodos())
      };
    }

    return this.presentation;
  }

  private probeMode(): void {
    if (!this.live || !this.uiCtx) return;

    this.uiCtx.setWidget(WIDGET_KEY, (tui) => {
      this.observeMode(tui.mode);

      return { render: () => [], invalidate() {} };
    });
    this.uiCtx.setWidget(WIDGET_KEY, undefined);
  }

  private observeMode(mode: TuiMode): void {
    if (mode === this.tuiMode) return;

    this.tuiMode = mode;
    this.syncWorkingMessage();
  }

  private syncWorkingMessage(): void {
    if (!this.uiCtx) return;

    this.uiCtx.setActivity(
      this.collapsed && this.tuiMode === "fullscreen"
        ? this.refreshPresentation().snapshot?.activity
        : undefined
    );
  }
}

function prepareTodoPresentation(tasks: readonly Task[]) {
  const hierarchy = deriveTaskHierarchy(tasks);
  if (!hierarchy) return undefined;
  const all = hierarchy.entries.filter((entry) => entry.task.status !== "deleted");
  if (all.length === 0) return undefined;

  const completedCount = all.filter((entry) => entry.task.status === "completed").length;
  const inProgress = all.filter((entry) => entry.task.status === "in_progress");
  let overallStatus: TaskStatus = completedCount === all.length ? "completed" : "pending";
  if (inProgress.length > 0) overallStatus = "in_progress";
  const showIds = tasks.some(
    (task) => task.parentId !== undefined || (task.blockedBy?.length ?? 0) > 0
  );
  const firstActive = inProgress[0]?.task;
  const activeText = firstActive
    ? presentCompactTaskText(firstActive.inProgressLabel ?? "") ||
      presentCompactTaskText(firstActive.subject)
    : "";
  let activity = activeText || undefined;
  if (activity && inProgress.length > 1) activity += ` (+${inProgress.length - 1} more)`;
  const maxBody = MAX_WIDGET_LINES - 1;
  const overflowing = all.length > maxBody;
  const visible = overflowing ? selectOverflowEntries(all, maxBody - 1) : all;
  const hiddenCount = all.length - visible.length;
  const hiddenCompleted =
    completedCount - visible.filter((entry) => entry.task.status === "completed").length;
  const hiddenActive = hiddenCount - hiddenCompleted;
  const overflowParts: string[] = [];
  if (hiddenCompleted > 0) overflowParts.push(`${hiddenCompleted} completed`);
  if (hiddenActive > 0) overflowParts.push(`${hiddenActive} active`);
  const overflowText = `+${hiddenCount} more (${overflowParts.join(", ")})`;
  const entries = projectTaskTreeEntries(visible, { hasTrailingRoot: overflowing });

  return {
    activity,
    render(theme: TaskTheme, width: number, options: { collapsed: boolean }): string[] {
      const truncate = (line: string) => clipToWidth(line, width);
      const lines = [
        truncate(
          theme.fg(
            TASK_STATUS_COLOR[overallStatus],
            `${TUI_GLYPHS.taskStatus[overallStatus]} Todos (${completedCount}/${all.length} completed)`
          )
        )
      ];
      if (options.collapsed) return lines;

      for (const entry of entries) {
        const indentation = entry.ancestorHasFollowingSibling
          .map((next) => (next ? `${theme.fg("dim", TODO_TREE_GLYPH.guide)}  ` : "   "))
          .join("");
        const branch = entry.isLastSibling ? TODO_TREE_GLYPH.lastBranch : TODO_TREE_GLYPH.branch;
        const line = formatTaskLine(entry.task, theme, { showId: showIds });
        lines.push(truncate(`${indentation}${theme.fg("dim", branch)} ${line}`));
      }

      if (overflowing) {
        lines.push(
          truncate(
            `${theme.fg("dim", TODO_TREE_GLYPH.lastBranch)} ${theme.fg("dim", overflowText)}`
          )
        );
      }

      return lines;
    }
  };
}

function selectOverflowEntries(
  entries: readonly TaskHierarchyEntry[],
  budget: number
): readonly TaskHierarchyEntry[] {
  const unfinished = [
    ...entries.filter((entry) => entry.task.status === "in_progress"),
    ...entries.filter((entry) => entry.task.status === "pending")
  ];
  const requiredIds = new Set(
    unfinished.flatMap(({ ancestorIds, task }) => [...ancestorIds, task.id])
  );
  const fits = requiredIds.size <= budget;
  const selectedIds = new Set(fits ? requiredIds : []);

  for (const entry of fits ? entries : unfinished) {
    const missing = [...entry.ancestorIds, entry.task.id].filter((id) => !selectedIds.has(id));
    if (selectedIds.size + missing.length <= budget) for (const id of missing) selectedIds.add(id);
  }

  return entries.filter((entry) => selectedIds.has(entry.task.id));
}
