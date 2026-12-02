import { dirname } from "node:path";

import { genericAdapter } from "./adapters/generic.ts";
import {
  isCancelled,
  pendingLifecycles,
  type BorrowedToolResult,
  type DisplayCall,
  type DisplayAction,
  type ExplorationItem,
  type ExplorationScope,
  type McpFacts,
  type Outcome,
  type SummaryCategory,
  type SummaryItem,
  type ToolDisplayAdapter
} from "./contracts.ts";
import { resolveInvocationPath } from "./invocation.ts";
import { fallbackItems } from "./run-summary.ts";

export type CardInterpretationInput = {
  readonly args: unknown;
  readonly result: BorrowedToolResult | undefined;
  readonly pending: boolean;
  readonly failed: boolean;
};

export type GroupKey = {
  readonly scope: ExplorationScope;
  readonly title: string | undefined;
};

export type CardInterpretation = {
  readonly adapter: ToolDisplayAdapter;
  readonly pending: boolean;
  readonly outcome: Outcome;
  readonly mcp: McpFacts | undefined;
};

export type CallInterpretation = CardInterpretation & {
  readonly action: DisplayAction | undefined;
  readonly exploration: readonly ExplorationItem[];
  readonly group: GroupKey | undefined;
  readonly summaryItems: readonly SummaryItem[];
  readonly summaryCategories: readonly SummaryCategory[];
};

export type DisplayFailure = {
  readonly kind: "adapter" | "renderer";
  readonly adapter: ToolDisplayAdapter;
  readonly error: unknown;
};

export type DisplayFailureHandler = (failure: DisplayFailure) => void;

class AdapterFailed extends Error {
  constructor(readonly failure: DisplayFailure) {
    super(`display adapter ${failure.adapter.id} failed`, { cause: failure.error });
  }
}

const PRESENTATION_CALLBACKS = new Set<PropertyKey>([
  "invocation",
  "code",
  "headingVerbs",
  "summary",
  "textParts",
  "notices",
  "nestedCalls",
  "imageCaptionMimeType",
  "progress"
] satisfies (keyof ToolDisplayAdapter)[]);

export class AdapterEvaluator {
  private failed: ToolDisplayAdapter | undefined;

  constructor(
    private selected: () => ToolDisplayAdapter,
    private onFailure: DisplayFailureHandler | undefined,
    private onChange?: () => void
  ) {}

  get adapter(): ToolDisplayAdapter {
    const selected = this.selected();

    return this.failed === selected ? genericAdapter : selected;
  }

  interpret<Value>(derive: (adapter: ToolDisplayAdapter) => Value): Value {
    const adapter = this.adapter;

    try {
      return derive(adapter);
    } catch (error) {
      if (adapter === genericAdapter) throw error;
      this.record({ kind: "adapter", adapter, error });

      return derive(genericAdapter);
    }
  }

  presentation(adapter: ToolDisplayAdapter): ToolDisplayAdapter {
    if (adapter === genericAdapter) return adapter;

    return new Proxy(
      {
        get id() {
          return adapter.id;
        },
        get family() {
          return adapter.family;
        }
      },
      {
        get: (_target, key) => {
          const value: unknown = Reflect.get(adapter, key);
          if (!PRESENTATION_CALLBACKS.has(key) || typeof value !== "function") return value;

          return (...args: unknown[]): unknown => {
            try {
              const result: unknown = Reflect.apply(value, adapter, args);

              return result;
            } catch (error) {
              const failure = { kind: "adapter", adapter, error } as const;
              this.record(failure, true);
              throw new AdapterFailed(failure);
            }
          };
        }
      }
    );
  }

  render<Value>(interpreted: () => ToolDisplayAdapter | undefined, work: () => Value): Value {
    try {
      return work();
    } catch (error) {
      if (!(error instanceof AdapterFailed)) {
        const adapter = interpreted();
        if (!adapter || adapter === genericAdapter) throw error;
        this.record({ kind: "renderer", adapter, error }, true);
      }

      return work();
    }
  }

  private record(failure: DisplayFailure, change = false): void {
    const { adapter } = failure;
    if (this.selected() !== adapter || this.failed === adapter) return;
    this.failed = adapter;

    try {
      this.onFailure?.(failure);
    } catch {}

    if (change) this.onChange?.();
  }
}

export function sameScope(
  left: ExplorationScope | undefined,
  right: ExplorationScope | undefined
): boolean {
  return left?.kind === right?.kind && left?.value === right?.value;
}

export function sameGroupKey(left: GroupKey | undefined, right: GroupKey | undefined): boolean {
  if (!left || !right) return left === right;

  return left.title === right.title && sameScope(left.scope, right.scope);
}

function normalizedScope(
  scope: ExplorationScope | undefined,
  cwd: string
): ExplorationScope | undefined {
  if (!scope) return undefined;
  if (scope.kind === "filter") return { ...scope };
  const path = resolveInvocationPath(scope.value, cwd);

  return path === undefined
    ? undefined
    : { kind: "directory", value: scope.kind === "file" ? dirname(path) : path };
}

function groupKey(
  items: readonly ExplorationItem[],
  title: string | undefined,
  cwd: string
): GroupKey | undefined {
  const scope = normalizedScope(items[0]?.scope, cwd);
  if (!scope || !items.every((item) => sameScope(scope, normalizedScope(item.scope, cwd))))
    return undefined;

  return { scope, title };
}

function cardMeaning({
  adapter,
  args,
  result,
  pending,
  recorded
}: Omit<CardInterpretationInput, "failed"> & {
  adapter: ToolDisplayAdapter;
  recorded: Outcome;
}): CardInterpretation {
  const mcp = adapter.mcp?.(args, result);
  const reported = result && !pending ? adapter.outcome?.(result) : undefined;
  const outcomes = [recorded, reported];
  let outcome: Outcome = "success";
  if (outcomes.includes("cancelled")) outcome = "cancelled";
  else if (outcomes.includes("failure")) outcome = "failure";
  else if (outcomes.includes("unavailable")) outcome = "unavailable";

  return { adapter, pending, outcome, mcp };
}

export function interpretCard(
  input: CardInterpretationInput,
  evaluator: AdapterEvaluator
): CardInterpretation {
  return evaluator.interpret((adapter) =>
    cardMeaning({
      adapter,
      args: input.args,
      result: input.result,
      pending: input.pending,
      recorded: input.failed ? "failure" : "success"
    })
  );
}

export function interpret(
  call: DisplayCall,
  cwd: string,
  evaluator: AdapterEvaluator
): CallInterpretation {
  const owner = call.adapter;
  const { args, result, name } = call;
  const pending = pendingLifecycles.has(call.lifecycle);
  const recorded = isCancelled(call) ? "cancelled" : call.outcome;

  return evaluator.interpret((candidate): CallInterpretation => {
    const adapter =
      result && candidate.supports?.(args, result) === false ? genericAdapter : candidate;
    const meaning = cardMeaning({ adapter, args, result, pending, recorded });
    const exploration = adapter.exploration?.(args, result) ?? [];

    return {
      action: adapter.action?.(args, result),
      ...meaning,
      exploration,
      group: groupKey(exploration, adapter.groupTitle, cwd),
      summaryItems: owner.omitFromSummary
        ? []
        : (adapter.summaryItems?.(args, { result, change: call.change, cwd }) ??
          fallbackItems(adapter.family, name, call.change)),
      summaryCategories: adapter.summaryCategories ?? []
    };
  });
}
