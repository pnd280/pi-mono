import { compactDisplayText } from "@pi-mono/libs/tui/terminal-text";
import { relativeDisplayPath } from "@pi-mono/utils/paths";

import type {
  ChangeFact,
  DisplayCall,
  NestedChange,
  Outcome,
  SummaryCategory,
  SummaryItem,
  SummaryNotice,
  ToolFamily
} from "./contracts.ts";
import { changedLines } from "./diff.ts";
import type { CallInterpretation } from "./interpretation.ts";
import { resolveInvocationPath } from "./invocation.ts";
import { record } from "./values.ts";

const TOOL_PREFIX = "other:";

const builtinCategories: ReadonlyMap<string, SummaryCategory> = new Map(
  [
    { id: "create", count: { one: "created {n} file", other: "created {n} files" } },
    { id: "edit", count: { one: "edited {n} file", other: "edited {n} files" } },
    { id: "shell", count: { one: "ran {n} command", other: "ran {n} commands" } },
    { id: "mcp", count: { one: "{n} MCP call", other: "{n} MCP calls" } },
    { id: "search", count: { one: "{n} search", other: "{n} searches" } },
    { id: "list", count: { one: "listed {n} dir", other: "listed {n} dirs" } },
    { id: "read", count: { one: "read {n} file", other: "read {n} files" } }
  ].map((category) => [category.id, category])
);

export function writeCategory(change: ChangeFact | undefined): "create" | "edit" {
  return change?.change === "creation" ? "create" : "edit";
}

export function pathSummaryItem(
  category: string,
  path: string,
  cwd: string
): SummaryItem & { identity: string } {
  const resolved = resolveInvocationPath(path, cwd);

  return {
    category,
    identity: `path\0${resolved ?? path}`,
    ...(resolved === undefined ? {} : { path: resolved })
  };
}

export function fallbackItems(
  family: ToolFamily,
  tool: string,
  change: ChangeFact | undefined
): SummaryItem[] {
  switch (family) {
    case "read":
    case "search":
    case "list":
    case "shell":
    case "edit":
      return [{ category: family }];
    case "write":
      return [{ category: writeCategory(change) }];
    case "invocation":
      return [{ category: `${TOOL_PREFIX}${tool}` }];
  }
}

export type SummaryCounts = {
  readonly failed: number;
  readonly cancelled: number;
  readonly unavailable: number;
};

export type SummarySegment = {
  readonly category: SummaryCategory;
  readonly count: number;
  readonly counts: SummaryCounts;
  readonly toolNamed: boolean;
};

export type ChangedFile = {
  readonly path: string;
  readonly created: boolean;
  readonly outcome: Outcome;
  readonly changes: number;
  readonly lines: { readonly added: number; readonly removed: number } | undefined;
};

export type RunSummary = {
  readonly segments: readonly SummarySegment[];
  readonly changes: readonly ChangedFile[];
};

function resolveCategory(
  id: string,
  declared: ReadonlyMap<string, SummaryCategory>
): Pick<SummarySegment, "category" | "toolNamed"> {
  const category = builtinCategories.get(id) ?? declared.get(id);
  if (category) return { category, toolNamed: false };
  const name = compactDisplayText(id.slice(TOOL_PREFIX.length));

  return {
    category: {
      id,
      count: { one: `${name} ×{n}`, other: `${name} ×{n}` }
    },
    toolNamed: true
  };
}

export function counts(states: readonly Outcome[]): SummaryCounts {
  const count = (state: Outcome) => states.filter((value) => value === state).length;

  return {
    failed: count("failure"),
    cancelled: count("cancelled"),
    unavailable: count("unavailable")
  };
}

function addedLines(
  previous: ChangedFile | undefined,
  lines: ChangedFile["lines"]
): ChangedFile["lines"] {
  if (!previous || previous.changes === 0) return lines;
  if (!lines || !previous.lines) return undefined;

  return {
    added: previous.lines.added + lines.added,
    removed: previous.lines.removed + lines.removed
  };
}

type FileChange = {
  path: string;
  created: boolean;
  outcome: Outcome;
  lines: ChangedFile["lines"];
};

function nestedItem(change: NestedChange, cwd: string): SummaryItem {
  const category = change.created ? "create" : "edit";

  return change.path === undefined ? { category } : pathSummaryItem(category, change.path, cwd);
}

function fileChanges(
  call: DisplayCall,
  { adapter, outcome, summaryItems }: CallInterpretation,
  cwd: string
): FileChange[] {
  const lines =
    outcome === "success"
      ? changedLines(adapter.patch ? record(call.result?.details).patch : undefined, call.change)
      : undefined;
  const own = summaryItems.flatMap(({ category, path }) =>
    path !== undefined && (category === "create" || category === "edit")
      ? [{ path, created: category === "create", outcome, lines }]
      : []
  );
  const nested = (call.nestedChanges ?? []).flatMap((change) => {
    const { path } = nestedItem(change, cwd);

    return path === undefined
      ? []
      : [{ path, created: change.created, outcome: change.outcome, lines: change.lines }];
  });

  return [...own, ...nested];
}

function changedFiles(
  members: readonly DisplayCall[],
  cwd: string,
  interpretation: (call: DisplayCall) => CallInterpretation
): ChangedFile[] {
  const files = new Map<string, ChangedFile>();

  for (const call of members)
    for (const { path, created, outcome, lines } of fileChanges(call, interpretation(call), cwd)) {
      const previous = files.get(path);
      const succeeded = outcome === "success";

      files.set(path, {
        path: relativeDisplayPath(path, cwd),
        created: created || previous?.created === true,
        outcome,
        changes: (previous?.changes ?? 0) + (succeeded ? 1 : 0),
        lines: succeeded ? addedLines(previous, lines) : previous?.lines
      });
    }

  return [...files.values()];
}

export function buildRunSummary(
  members: readonly DisplayCall[],
  cwd: string,
  interpretation: (call: DisplayCall) => CallInterpretation,
  notices: (call: DisplayCall) => readonly SummaryNotice[] = () => []
): RunSummary {
  const declared = new Map<string, SummaryCategory>();
  const categories = new Map<string, Map<string, Outcome>>();

  const declare = (category: SummaryCategory) => {
    if (!builtinCategories.has(category.id) && !declared.has(category.id))
      declared.set(category.id, category);
  };

  const add = (category: string, key: string, outcome: Outcome) => {
    const entries = categories.get(category) ?? new Map<string, Outcome>();
    categories.set(category, entries);
    entries.set(key, outcome);
  };

  for (const call of members) {
    const interpreted = interpretation(call);
    const supplied = interpreted.summaryItems;
    if (supplied.length) interpreted.summaryCategories.forEach(declare);

    supplied.forEach((item, position) => {
      const key =
        item.identity === undefined ? `call\0${call.key}\0${position}` : `id\0${item.identity}`;
      add(item.category, key, interpreted.outcome);
    });

    (call.nestedChanges ?? []).forEach((change, position) => {
      const item = nestedItem(change, cwd);
      const key =
        item.identity === undefined ? `nested\0${call.key}\0${position}` : `id\0${item.identity}`;
      add(item.category, key, change.outcome);
    });

    for (const notice of notices(call)) {
      declare(notice.category);
      add(notice.category.id, `notice\0${notice.identity}`, "success");
    }
  }

  return {
    segments: [...categories].map(([id, entries]) => ({
      ...resolveCategory(id, declared),
      count: entries.size,
      counts: counts([...entries.values()])
    })),
    changes: changedFiles(members, cwd, interpretation)
  };
}
