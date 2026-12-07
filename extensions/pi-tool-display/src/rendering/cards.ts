import { getCapabilities, truncateToWidth, type Component } from "@earendil-works/pi-tui";
import { displayText } from "@pi-mono/libs/tui/terminal-text";

import { genericAdapter } from "../adapters/generic.ts";
import { isLive, type BorrowedToolResult, type ToolDisplayAdapter } from "../contracts.ts";
import { AdapterEvaluator, interpretCard, type CardInterpretation } from "../interpretation.ts";
import { heading } from "./headings.ts";
import { progressHeading } from "./progress.ts";
import { PreparedResult } from "./result-content.ts";
import type {
  CardRendererOptions,
  ToolDisplayRenderers,
  DisplayContext,
  DisplayTheme,
  MarkerColor,
  PreparedCard,
  Projection
} from "./types.ts";

type Slot = "call" | "result";

function lazy<T>(prepare: () => T): () => T {
  let cached: { value: T } | undefined;

  return () => (cached ??= { value: prepare() }).value;
}

function prepareCard(
  interpretation: CardInterpretation,
  base: Omit<Projection, "adapter" | "mcp" | "outcome" | "summary" | "markerColor">,
  evaluator: AdapterEvaluator
): (markerColor: MarkerColor | undefined) => PreparedCard {
  const context = lazy(() => ({
    ...base.context,
    isPartial: interpretation.pending,
    isError: interpretation.outcome === "failure" || interpretation.outcome === "cancelled"
  }));
  const adapter = evaluator.presentation(interpretation.adapter);
  const invocation = lazy(() => adapter.invocation?.(base.context.args, base.result));
  const code = lazy(() => adapter.code?.(base.context.args));
  const headingVerbs = lazy(() => adapter.headingVerbs?.(base.context.args));
  const progress = lazy(() => adapter.progress?.(base.context.args, base.result));
  const summary = lazy(() => {
    if (!base.result || interpretation.pending || interpretation.outcome === "unavailable")
      return undefined;
    const value = adapter.summary?.(base.result, {
      args: base.context.args,
      outcome: interpretation.outcome,
      operation: base.call?.operation,
      durationMs: base.call ? base.call.durationMs : base.context.durationMs,
      expanded: base.expanded
    });

    return value && displayText(value.text).trim() ? value : undefined;
  });
  const preparedResult = lazy(() => new PreparedResult(prepared(undefined)));
  const prepared = (markerColor: MarkerColor | undefined): PreparedCard => ({
    ...base,
    markerColor,
    adapter,
    get context() {
      return context();
    },
    get outcome() {
      return interpretation.outcome;
    },
    get mcp() {
      return interpretation.mcp;
    },
    get summary() {
      return summary();
    },
    get invocation() {
      return invocation();
    },
    get code() {
      return code();
    },
    get headingVerbs() {
      return headingVerbs();
    },
    get progress() {
      return progress();
    },
    get preparedResult() {
      return preparedResult();
    }
  });

  return prepared;
}

function hasAnimatedHeading(card: PreparedCard): boolean {
  if (card.group && !card.expanded)
    return card.group.members[0] === card.call && card.group.members.some(isLive);

  return card.call ? isLive(card.call) : card.context.isPartial;
}

type PreparedRow = {
  width: number;
  revision: number | undefined;
  phases: [PreparedCard, PreparedCard] | undefined;
  phaseRows?: [string[]?, string[]?];
  progressStale?: () => boolean;
  expanded: boolean;
  adapter: ToolDisplayAdapter;
  interpreted: ToolDisplayAdapter;
  images: ReturnType<typeof getCapabilities>["images"];
  card: PreparedCard;
  rows: Partial<Record<Slot, string[]>>;
};

class CardRow {
  private callArgs: { value: unknown } | undefined;
  private result: BorrowedToolResult | undefined;
  private prepared: PreparedRow | undefined;
  private standalone: AdapterEvaluator | undefined;

  constructor(
    private name: string,
    private adapter: ToolDisplayAdapter,
    private options: CardRendererOptions,
    private context: DisplayContext,
    private theme: DisplayTheme
  ) {}

  update(
    slot: Slot,
    context: DisplayContext,
    theme: DisplayTheme,
    result?: BorrowedToolResult
  ): void {
    if (slot === "call") this.callArgs = { value: context.args };
    this.context = this.callArgs ? { ...context, args: this.callArgs.value } : context;
    this.theme = theme;
    if (result !== undefined) this.result = result;
    this.invalidate();
  }

  invalidate(): void {
    this.prepared = undefined;
  }

  private get evaluator(): AdapterEvaluator {
    const { binding, onFailure } = this.options;
    if (binding) return binding.coordinator.evaluator(binding.call);

    return (this.standalone ??= new AdapterEvaluator(() => this.adapter, onFailure));
  }

  private get expanded(): boolean {
    const { binding } = this.options;

    return binding?.coordinator.calls.has(binding.call.key)
      ? binding.call.expanded
      : this.context.expanded;
  }

  private preparedFor(width: number): PreparedRow {
    const call = this.options.binding?.call;
    const adapter = this.evaluator.adapter;
    const expanded = this.expanded;
    const revision = call?.revision;
    const images = getCapabilities().images;
    const current = this.prepared;

    if (
      current?.width === width &&
      current.revision === revision &&
      current.expanded === expanded &&
      current.adapter === adapter &&
      current.images === images
    )
      return current;

    const interpretation = this.interpretation();
    const prepare = this.prepare(interpretation, { width, expanded });
    const card = prepare(undefined);
    this.prepared = {
      width,
      revision,
      phases: hasAnimatedHeading(card) ? [prepare("muted"), prepare("dim")] : undefined,
      expanded,
      adapter,
      interpreted: interpretation.adapter,
      images,
      card,
      rows: {}
    };

    return this.prepared;
  }

  render(slot: Slot, width: number): string[] {
    return this.evaluator.render(
      () => this.prepared?.interpreted,
      () => {
        if (slot === "call" && this.result !== undefined) this.renderSlot("result", width);

        return this.renderSlot(slot, width);
      }
    );
  }

  private renderSlot(slot: Slot, width: number): string[] {
    const { binding } = this.options;
    const current = this.preparedFor(width);
    const rows = (card: PreparedCard) =>
      this.slotRows(slot, card, current, Date.now()).map((row) => truncateToWidth(row, width, ""));
    const { phases } = current;

    if (slot !== "call" || !phases) return (current.rows[slot] ??= rows(current.card));

    if (current.progressStale?.()) {
      delete current.phaseRows;
      delete current.progressStale;
    }

    const phase = (binding?.coordinator.phase ?? 0) ? 1 : 0;
    current.phaseRows ??= [];

    return (current.phaseRows[phase] ??= rows(phases[phase]));
  }

  private interpretation(): CardInterpretation {
    const { binding } = this.options;
    if (binding) return binding.coordinator.interpretation(binding.call);

    return interpretCard(
      {
        args: this.context.args,
        result: this.result,
        pending: this.context.isPartial,
        failed: this.context.isError
      },
      this.evaluator
    );
  }

  private slotRows(slot: Slot, card: PreparedCard, current: PreparedRow, now: number): string[] {
    const progress = card.progress;

    if (progress) {
      if (slot === "call") {
        const heading = progressHeading(progress, card, now);
        current.progressStale ??= heading.stale;

        return heading.rows;
      }

      if (!card.expanded)
        return progress.resultPreview
          ? card.preparedResult.progressPreview()
          : card.preparedResult.progressNotices();
    }

    return slot === "call" ? heading(card) : card.preparedResult.rows();
  }

  private prepare(
    interpretation: CardInterpretation,
    view: Pick<Projection, "width" | "expanded">
  ): (markerColor: MarkerColor | undefined) => PreparedCard {
    const { binding } = this.options;
    const call = binding?.call;
    const selected = interpretation.adapter;
    const group = binding?.coordinator.group(binding.call);

    return prepareCard(
      interpretation,
      {
        ...view,
        name: call ? displayText(call.name) : this.name,
        showParameters:
          selected.alwaysShowParameters === true || this.options.showParameters === true,
        context: call ? { ...this.context, args: call.args } : this.context,
        theme: this.theme,
        call,
        result: call?.result ?? this.result,
        group:
          group && binding
            ? {
                ...group,
                exploration: binding.coordinator.interpretation(binding.call).exploration,
                interpret: (member) => binding.coordinator.interpretation(member)
              }
            : undefined
      },
      this.evaluator
    );
  }
}

class CardSlot implements Component {
  constructor(
    private row: CardRow,
    private slot: Slot
  ) {}

  update(row: CardRow, slot: Slot): void {
    this.row = row;
    this.slot = slot;
  }

  render(width: number): string[] {
    return this.row.render(this.slot, width);
  }

  invalidate(): void {
    this.row.invalidate();
  }
}

export function createToolDisplayRenderers(
  name: string,
  adapter: ToolDisplayAdapter = genericAdapter,
  options: CardRendererOptions = {}
): ToolDisplayRenderers {
  const { binding } = options;
  const states = new WeakMap<object, CardRow>();
  const title = displayText(name);

  const component = (
    slot: Slot,
    context: DisplayContext,
    theme: DisplayTheme,
    result?: BorrowedToolResult
  ): Component => {
    let row = states.get(context.state);

    if (!row) {
      row = new CardRow(title, adapter, options, context, theme);
      states.set(context.state, row);
    }

    row.update(slot, context, theme, result);

    if (!binding && context.lastComponent instanceof CardSlot) {
      context.lastComponent.update(row, slot);

      return context.lastComponent;
    }

    return new CardSlot(row, slot);
  };

  return {
    renderShell: "self",
    renderCall(args, theme, context) {
      return component("call", { ...context, args }, theme);
    },
    renderResult(result, options, theme, context) {
      return component(
        "result",
        {
          ...context,
          expanded: options.expanded,
          isPartial: options.isPartial
        },
        theme,
        result
      );
    }
  };
}
