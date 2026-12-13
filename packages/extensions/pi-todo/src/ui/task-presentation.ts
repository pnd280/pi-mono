import type { Theme } from "@earendil-works/pi-coding-agent";
import { TUI_GLYPHS } from "@pi-mono/libs/tui/glyphs";

import { presentCompactTaskText, TASK_STATUS_TEXT } from "../contract.ts";
import type { TaskTreeEntry } from "../state/hierarchy.ts";
import type { Task, TaskStatus } from "../state/model.ts";

export type TaskTheme = Pick<Theme, "fg" | "strikethrough">;

export const TASK_STATUS_COLOR = {
  pending: "accent",
  in_progress: "accent",
  completed: "success",
  deleted: "muted"
} satisfies Record<TaskStatus, Parameters<Theme["fg"]>[0]>;

const TODO_TREE_GLYPH = {
  guide: TUI_GLYPHS.tree.guide,
  branch: `${TUI_GLYPHS.tree.branch}${TUI_GLYPHS.tree.horizontal}`,
  lastBranch: `${TUI_GLYPHS.tree.lastBranch}${TUI_GLYPHS.tree.horizontal}`
};

const TODO_DEPENDENCY_GLYPH = "⊣";

type TreePosition = Pick<TaskTreeEntry, "ancestorHasFollowingSibling" | "isLastSibling">;

function treeIndent(hasFollowingSibling: readonly boolean[]) {
  return hasFollowingSibling.map((next) => (next ? `${TODO_TREE_GLYPH.guide}  ` : "   ")).join("");
}

export function taskTreeBranch(position: TreePosition): string {
  const branch = position.isLastSibling ? TODO_TREE_GLYPH.lastBranch : TODO_TREE_GLYPH.branch;

  return `${treeIndent(position.ancestorHasFollowingSibling)}${branch}`;
}

export function taskTreeContinuation(position: TreePosition, hasChildren: boolean): string {
  const columns = [...position.ancestorHasFollowingSibling, !position.isLastSibling];

  return `${treeIndent(columns)}${hasChildren ? TODO_TREE_GLYPH.guide : " "}`;
}

export function statusGlyph(status: TaskStatus, theme: Pick<Theme, "fg">): string {
  return theme.fg(TASK_STATUS_COLOR[status], TUI_GLYPHS.taskStatus[status]);
}

export function formatTaskSubject(task: Task, theme: TaskTheme): string {
  const finished = task.status === "completed" || task.status === "deleted";
  const subject = theme.fg(finished ? "dim" : "text", presentCompactTaskText(task.subject));

  return finished ? theme.strikethrough(subject) : subject;
}

export function formatTaskText(
  task: Task,
  theme: TaskTheme,
  options: { showId: boolean; showStatus?: boolean }
): string {
  const parts: string[] = [];
  if (options.showStatus) parts.push(theme.fg("dim", `${TASK_STATUS_TEXT[task.status]} ·`));
  if (options.showId) parts.push(theme.fg("accent", `#${task.id}`));
  parts.push(formatTaskSubject(task, theme));

  if (task.status === "in_progress" && task.inProgressLabel) {
    const inProgressLabel = presentCompactTaskText(task.inProgressLabel);
    if (inProgressLabel) parts.push(theme.fg("dim", `(${inProgressLabel})`));
  }

  if (task.blockedBy && task.blockedBy.length > 0) {
    parts.push(
      theme.fg("dim", `${TODO_DEPENDENCY_GLYPH} ${task.blockedBy.map((id) => `#${id}`).join(",")}`)
    );
  }

  return parts.join(" ");
}
