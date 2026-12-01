import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { TUI_GLYPHS } from "@pi-mono/libs/tui/glyphs";
import { compactDisplayText } from "@pi-mono/libs/tui/terminal-text";
import { pack, wrapRows } from "@pi-mono/libs/tui/text-budget";
import { formatTokenCount } from "@pi-mono/libs/tui/token-count";

import type { JobRecord } from "../details.ts";
import type { TaskRecord } from "../tasks/records.ts";
import type { Tasks } from "../tasks/registry.ts";
import { elapsed } from "../tasks/render.ts";

/** Panel views, in Tab order, with the list text when no entry matches. The last three also order the list. An active job is background work. */
export const views = [
  {
    label: "all",
    empty: "No tasks or jobs.",
    match: (_task: TaskRecord) => true,
    matchJob: (_job: JobRecord) => true
  },
  {
    label: "running",
    empty: "No running tasks.",
    match: (task: TaskRecord) => task.state === "active" && !task.background,
    matchJob: (_job: JobRecord) => false
  },
  {
    label: "background",
    empty: "No background tasks or jobs.",
    match: (task: TaskRecord) => task.state === "active" && task.background,
    matchJob: (job: JobRecord) => job.state === "active"
  },
  {
    label: "finished",
    empty: "No finished tasks or jobs.",
    match: (task: TaskRecord) => task.state === "inactive",
    matchJob: (job: JobRecord) => job.state === "inactive"
  }
] as const;

const groups = views.slice(1);

const groupOf = (task: TaskRecord) => groups.findIndex((group) => group.match(task));

/**
 * One board row. `lead` holds the tree branch; `guides` prefixes the task's wrapped rows. It continues the ancestors' guides and, for a task with children, the stem down to them. A job is always a root row.
 */
export type BoardEntry = { group: number; lead: string; guides: string } & (
  | { kind: "task"; task: TaskRecord }
  | { kind: "job"; job: JobRecord }
);

export const entryId = (entry: BoardEntry): string =>
  entry.kind === "task" ? entry.task.task_id : entry.job.job_id;

export type BoardRows = { lines: string[]; targets: (number | undefined)[] };

/**
 * Orders tasks and jobs as running, background, then finished. Each tree stays together in the group of its most active task. Tasks whose parent is not listed, because it is filtered out, are roots. Jobs follow the tasks of their group.
 */
export function boardEntries(
  rows: readonly TaskRecord[],
  jobs: readonly JobRecord[] = []
): BoardEntry[] {
  const { guide, branch, lastBranch, horizontal } = TUI_GLYPHS.tree;
  const listed = new Set(rows.map((task) => task.task_id));
  const roots: TaskRecord[] = [];
  const children = new Map<string, TaskRecord[]>();

  for (const task of rows) {
    const parent = task.parent_task_id;
    if (!parent || !listed.has(parent)) roots.push(task);
    else if (children.has(parent)) children.get(parent)?.push(task);
    else children.set(parent, [task]);
  }

  // Branches hang from the parent's status glyph, so its wrapped rows can carry a stem to them. `indent` holds the ancestors' continuing guides for every row below this task.
  type TaskEntry = BoardEntry & { kind: "task" };

  const walk = (task: TaskRecord, lead: string, indent: string, tree: TaskEntry[]): void => {
    const below = children.get(task.task_id) ?? [];
    tree.push({
      kind: "task",
      task,
      group: 0,
      lead,
      guides: `${indent}${below.length ? guide : " "} `
    });
    below.forEach((child, index) => {
      const last = index === below.length - 1;
      walk(
        child,
        `${indent}${last ? lastBranch : branch}${horizontal} `,
        `${indent}${last ? "   " : `${guide}  `}`,
        tree
      );
    });
  };

  const ordered: BoardEntry[][] = groups.map(() => []);

  for (const root of roots) {
    const tree: TaskEntry[] = [];
    walk(root, "", "", tree);
    const group = tree.reduce(
      (least, entry) => Math.min(least, groupOf(entry.task)),
      groups.length
    );

    for (const entry of tree) {
      entry.group = group;
      ordered[group]?.push(entry);
    }
  }

  for (const job of jobs) {
    const group = job.state === "active" ? 1 : 2;
    ordered[group]?.push({ kind: "job", job, group, lead: "", guides: "  " });
  }

  return ordered.flat();
}

/** Background tasks have no shared marker; the half-filled circle separates them from foreground work. */
const BACKGROUND_GLYPH = "◐";

type Status = { glyph: string; color: Parameters<Theme["fg"]>[0]; label: string };

/**
 * Completed tasks need no label: the check mark carries the outcome. Outcome glyphs name a cancellation in `error`, like pi-tool-display headings; card status details use `warning`.
 */
export function status(task: Pick<TaskRecord, "state" | "outcome" | "background">): Status {
  if (task.state === "active")
    return task.background
      ? { glyph: BACKGROUND_GLYPH, color: "warning", label: "" }
      : { glyph: TUI_GLYPHS.taskStatus.in_progress, color: "accent", label: "" };

  const { success, failure, cancelled } = TUI_GLYPHS.outcome;

  if (task.outcome === "completed") return { glyph: success, color: "success", label: "" };
  if (task.outcome === "failed") return { glyph: failure, color: "error", label: "failed" };

  return { glyph: cancelled, color: "error", label: "cancelled" };
}

/** The child's latest context use as `used/total`, with `?` for unknown use. */
export function contextLabel(task: TaskRecord): string {
  const { context } = task;
  if (!context) return "";
  const used = context.tokens === null ? "?" : formatTokenCount(context.tokens);

  return `${used}/${formatTokenCount(context.window)}`;
}

/**
 * Status label with the latest run's duration, the current tool of a direct child, the context use of an active task or the tokens of an inactive one, and the cost. Missing values, zero tokens, and a zero cost are left out.
 */
function taskMetadata(tasks: Tasks, task: TaskRecord): string[] {
  const { label } = status(task);
  // A run without an `end` has no recorded duration.
  let time = "";
  if (task.state === "active") time = elapsed(task.started_at, null);
  else if (task.ended_at !== null) time = elapsed(task.started_at, task.ended_at);
  const activity = task.state === "active" ? tasks.activity(task.task_id) : "";
  const live = task.state === "active" ? contextLabel(task) : "";
  const cost = task.usage && task.usage.cost > 0 ? `$${task.usage.cost.toFixed(3)}` : "";

  return [
    [label, time].filter(Boolean).join(" "),
    compactDisplayText(activity),
    // Non-breaking spaces keep the group on one row when it fits.
    live || usageParts(task, false).join("\u00a0"),
    cost
  ].filter(Boolean);
}

/** A job runs in the background; its rows use the background task glyph. */
const jobStatus = (job: JobRecord) =>
  status({
    state: job.state,
    outcome: job.state === "inactive" ? job.outcome : null,
    background: true
  });

/** Status label with the elapsed time or duration, and the exit code when there is one. */
function jobMetadata(job: JobRecord): string[] {
  let time = "";
  if (job.state === "active") time = elapsed(job.started_at, null);
  else if (job.ended_at !== null) time = elapsed(job.started_at, job.ended_at);

  return [
    [jobStatus(job).label, time].filter(Boolean).join(" "),
    job.exit_code === null ? "" : `exit ${job.exit_code}`
  ].filter(Boolean);
}

/** Tokens, with cache use, the hit rate, and the three-decimal cost when `full`. */
export function usageParts(task: TaskRecord, full: boolean): string[] {
  const usage = task.usage;
  if (!usage) return [];
  const counts: (readonly [string, number])[] = [
    ["↑", usage.input],
    ["↓", usage.output],
    ...(full
      ? ([
          ["R", usage.cache_read],
          ["W", usage.cache_write]
        ] as const)
      : [])
  ];
  const cached = usage.cache_read > 0 || usage.cache_write > 0;
  const hit =
    full && cached && task.cache_hit !== undefined ? `CH${task.cache_hit.toFixed(1)}%` : "";
  const cost = full && usage.cost > 0 ? `$${usage.cost.toFixed(3)}` : "";

  return [
    ...counts
      .filter(([, count]) => count > 0)
      .map(([prefix, count]) => `${prefix}${formatTokenCount(count)}`),
    hit,
    cost
  ].filter(Boolean);
}

/**
 * Renders one row per task or job: status, description, and the muted model or `job`, with the other muted details aligned to the right edge. Narrow panels wrap a row under its description column and continue the tree guides. `targets` maps each line to its entry index.
 */
export function renderBoard(
  theme: Theme,
  tasks: Tasks,
  entries: readonly BoardEntry[],
  selected: number,
  width: number
): BoardRows {
  const lines: string[] = [];
  const targets: (number | undefined)[] = [];

  entries.forEach((entry, index) => {
    const { lead, guides } = entry;
    const { glyph, color } = entry.kind === "task" ? status(entry.task) : jobStatus(entry.job);
    const isSelected = index === selected;
    const description = compactDisplayText(
      entry.kind === "task" ? entry.task.description : entry.job.description
    );
    const cursor = isSelected ? theme.fg("accent", "→ ") : "  ";
    const model =
      entry.kind === "task"
        ? compactDisplayText(`${entry.task.model}:${entry.task.thinking}`)
        : "job";
    const details = (
      entry.kind === "task" ? taskMetadata(tasks, entry.task) : jobMetadata(entry.job)
    ).map((part) => theme.fg("muted", part));
    const separator = theme.fg("muted", " · ");
    const metadata = details.join(separator);
    const first = `${cursor}${theme.fg("dim", lead)}${theme.fg(color, glyph)} `;
    const rest = `  ${theme.fg("dim", guides)}`;
    const title = isSelected ? theme.fg("accent", description) : description;
    const room = Math.max(1, width - visibleWidth(first));
    const left = `${title}${theme.fg("muted", ` · ${model}`)}`;
    const alignRight = (row: string, used = 0) =>
      `${" ".repeat(room - used - visibleWidth(row))}${row}`;
    const gap = visibleWidth(metadata) ? 1 : 0;
    // A row that does not fit keeps the model and the details on their own rows, without a dangling separator. Wrapped details stay aligned to the right edge.
    const rows =
      visibleWidth(left) + gap + visibleWidth(metadata) <= room
        ? [gap ? `${left}${alignRight(metadata, visibleWidth(left))}` : left]
        : [
            ...wrapRows(title, room),
            ...wrapRows(theme.fg("muted", model), room),
            ...pack(details, separator, room).map((row) => alignRight(row))
          ];

    rows.forEach((row, line) => {
      lines.push(truncateToWidth(`${line ? rest : first}${row}`, width, ""));
      targets.push(index);
    });
  });

  return { lines, targets };
}
