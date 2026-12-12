import type {
  CallReference,
  DisplayCall,
  DisplayGroup,
  NestedFact,
  Outcome,
  SummaryNotice,
  ToolDisplayAdapter,
  ToolResult
} from "../contracts.ts";
import type { DisplayFailureHandler } from "../interpretation.ts";
import type { ObservationSink } from "../observation/native.ts";
import { TranscriptCoordinator, type ResultStatus, type ValidatedArgs } from "./coordinator.ts";
import { DisplayHistory, type HistorySource } from "./history.ts";
import { NESTED_CHANGE_ADAPTERS, nestedChanges, piNestedCalls } from "./nested-changes.ts";
import { SavedCalls, type SavedCallsOptions } from "./saved-calls.ts";
import { SavedOutputs } from "./saved-output.ts";

export type TranscriptMessage =
  | { kind: "boundary" }
  | { kind: "notice"; id: string; notice: SummaryNotice | undefined }
  | {
      kind: "result";
      id: string;
      name: string;
      result: ToolResult;
      outcome: Outcome;
      durationMs?: number;
    }
  | {
      kind: "assistant";
      source: object;
      timestamp: number;
      boundary?: boolean;
      calls: readonly { index: number; id: string; name: string; args: unknown }[];
      interruption?: { outcome: "cancelled" | "failure"; text: string };
    };

export type ToolSnapshot = {
  adapter: (name: string) => ToolDisplayAdapter | undefined;
  args: ValidatedArgs;
};

export type AssistantCall = Extract<TranscriptMessage, { kind: "assistant" }>["calls"][number];

type DisplaySessionOptions = Pick<SavedCallsOptions, "append" | "warn" | "savedPaths"> & {
  runtime: string;
  cwd: string;
  history: HistorySource;
  tools(): ToolSnapshot;
  expanded(): boolean;
  onFailure?: DisplayFailureHandler;
};

export class DisplaySession {
  readonly coordinator: TranscriptCoordinator;
  private history: DisplayHistory;
  private saved: SavedCalls;
  private output: SavedOutputs;
  private messages = new Set<string>();
  private assistants = new Map<object, DisplayCall | undefined>();
  private noticeAnchor: DisplayCall | undefined;
  private disposed = false;
  private snapshot: ToolSnapshot | undefined;
  private restoring = new Map<string, boolean>();
  private redrawn = new Set<DisplayCall>();
  constructor(private options: DisplaySessionOptions) {
    this.coordinator = new TranscriptCoordinator(options.runtime, {
      cwd: options.cwd,
      onSavedOutputChange: (call) => this.output.refresh(call),
      ...(options.onFailure ? { onFailure: options.onFailure } : {})
    });
    this.history = new DisplayHistory(options.history);
    this.saved = new SavedCalls({
      ...options,
      coordinator: this.coordinator,
      history: this.history
    });
    this.output = new SavedOutputs(this.coordinator);
  }
  refreshAdapters(): void {
    const tools = this.options.tools();
    this.coordinator.batch(() => {
      for (const call of this.coordinator.calls.values()) {
        if (call.origin !== "historical" || call.adapter.id !== "generic") continue;
        const selected = tools.adapter(call.name);
        const upgraded = selected && selected.id !== "generic" ? selected : undefined;
        this.coordinator.refreshTools(call, upgraded ?? call.adapter, tools.args);
        this.refreshNested(call);
      }
    });
  }
  selectAdapter(name: string): ToolDisplayAdapter | undefined {
    return (this.snapshot ?? this.options.tools()).adapter(name);
  }
  reconstruct<T>(update: () => T): T {
    const outer = !this.snapshot;
    this.snapshot ??= this.options.tools();

    try {
      return this.coordinator.batch(update);
    } finally {
      if (outer) {
        this.snapshot = undefined;
        this.restoreRedrawnGroups();
      }
    }
  }
  groupExpansion(): Map<string, boolean> {
    const expansion = new Map<string, boolean>();

    for (const call of this.coordinator.calls.values()) {
      const group = this.coordinator.group(call);
      if (group) expansion.set(this.identity(call.reference), group.expanded);
    }

    return expansion;
  }
  restoreGroups(expansion: Map<string, boolean>): void {
    this.restoring = expansion;
  }
  private restoreRedrawnGroups(): void {
    const groups = new Map<DisplayGroup, [DisplayCall, boolean]>();

    for (const call of this.redrawn) {
      const expanded = this.restoring.get(this.identity(call.reference));
      const group = this.coordinator.group(call);
      if (group && expanded !== undefined) groups.set(group, [call, expanded]);
    }

    this.redrawn.clear();
    this.coordinator.batch(() => {
      for (const [call, expanded] of groups.values()) this.coordinator.expand(call, expanded);
    });
  }
  private identity(reference: CallReference): string {
    const { messageTimestamp, contentIndex, toolCallId } = reference;

    return JSON.stringify([messageTimestamp, contentIndex, toolCallId]);
  }
  beginObservation(id: string, adapter: string): ObservationSink | undefined {
    const call = this.coordinator.byId(id);
    if (!call || call.origin !== "live" || call.adapter.id !== adapter) return undefined;
    this.saved.observe(call);

    return {
      started: () => this.coordinator.update(call, "executing"),
      fact: (fact) => this.saved.fact(call, fact),
      preview: (output) => this.coordinator.preview(call, output)
    };
  }
  beginNestedObservation(id: string): ((fact: NestedFact) => void) | undefined {
    for (let end = id.lastIndexOf("/"); end > 0; end = id.lastIndexOf("/", end - 1)) {
      const call = this.coordinator.byId(id.slice(0, end));
      const key = id.slice(end + 1);
      if (!call || !NESTED_CHANGE_ADAPTERS.has(call.adapter.id)) continue;

      return (fact) => {
        if (this.disposed) return;
        this.saved.nestedFact(call, key, fact);
        this.refreshNested(call);
      };
    }

    return undefined;
  }
  private refreshNested(call: DisplayCall): void {
    if (!NESTED_CHANGE_ADAPTERS.has(call.adapter.id)) return;
    const tools = this.snapshot ?? this.options.tools();
    this.coordinator.setNestedChanges(
      call,
      nestedChanges(
        piNestedCalls(call.result, call.reference.toolCallId),
        this.saved.nestedFacts(call),
        (name) => tools.adapter(name)?.id === `pi:${name}`
      )
    );
  }
  queued(id: string): void {
    const call = this.coordinator.byId(id);
    if (call && call.lifecycle !== "executing") this.coordinator.update(call, "queued");
  }
  result(id: string, result: ToolResult, status: ResultStatus): void {
    const call = this.publish(id, result, status);
    if (call && !status.partial) this.saved.end(call, status.outcome);
  }
  private publish(id: string, result: ToolResult, status: ResultStatus): DisplayCall | undefined {
    const { outcome, partial = false } = status;
    const call = this.coordinator.byId(id);
    if (!call) return;
    this.coordinator.batch(() => {
      if (!partial && outcome === "cancelled" && call.origin === "live" && !call.cancellation)
        this.coordinator.fact(call, { kind: "cancellation" });
      this.output.retain(call, result);
      this.coordinator.result(call, result, status);

      if (!partial) {
        this.saved.replay(call);
        this.refreshNested(call);
      }
    });

    return call;
  }
  message(
    input: TranscriptMessage | undefined,
    origin: DisplayCall["origin"],
    complete = true
  ): void {
    if (this.disposed || !input) return;
    const coordinator = this.coordinator;

    if (input.kind === "notice") {
      const key = `notice:${input.id}`;
      if (this.messages.has(key)) return;
      this.messages.add(key);
      const call = this.noticeAnchor;

      if (call) {
        coordinator.setBoundary(input, call, "group");
        if (input.notice) coordinator.addSummaryNotice(call, input.notice);
      }

      return;
    }

    if (input.kind === "boundary") {
      coordinator.boundary();
      this.noticeAnchor = undefined;

      return;
    }

    if (input.kind === "result") {
      const call = coordinator.byId(input.id);
      if (call?.name !== input.name) return;
      this.publish(input.id, input.result, {
        outcome: input.outcome,
        durationMs: input.durationMs
      });
      if (origin === "live" && complete) this.saved.finish(call, input.result, input.outcome);

      return;
    }

    const tools = this.snapshot ?? this.options.tools();
    coordinator.batch(() => {
      if (!this.assistants.has(input.source)) this.assistants.set(input.source, coordinator.last());
      const after = this.assistants.get(input.source);
      coordinator.setBoundary(input.source, input.boundary ? after : undefined);
      if (input.boundary) this.noticeAnchor = undefined;

      for (const content of input.calls) {
        const position = JSON.stringify([input.timestamp, content.index, content.id]);
        const existing = coordinator.byId(content.id);
        const selected =
          (existing?.name === content.name &&
          existing.origin === origin &&
          existing.reference.messageTimestamp === input.timestamp
            ? existing.adapter
            : undefined) ?? tools.adapter(content.name);

        if (!selected) {
          if (!this.messages.has(position)) coordinator.boundary();
          this.messages.add(position);
          this.noticeAnchor = undefined;
          continue;
        }

        const source = this.history.messageEntry(input.timestamp, content.index, content.id);
        const reference: CallReference = {
          messageTimestamp: input.timestamp,
          contentIndex: content.index,
          toolCallId: content.id,
          ...(source ? { messageEntryId: source } : {})
        };
        const call = coordinator.add({
          reference,
          name: content.name,
          args: content.args,
          adapter: selected,
          origin,
          expanded: this.options.expanded(),
          validated: tools.args
        });
        this.noticeAnchor = call;
        if (this.snapshot) this.redrawn.add(call);
        if (origin === "live" && complete) coordinator.update(call, "queued");
        if (call.lifecycle !== "complete" && input.interruption)
          coordinator.result(
            call,
            { content: [{ type: "text", text: input.interruption.text }], details: undefined },
            { outcome: input.interruption.outcome }
          );
        if (origin === "historical") this.saved.replay(call);
      }
    });
  }

  dispose(): void {
    this.disposed = true;
    this.coordinator.dispose();
    this.output.dispose();
    this.messages.clear();
    this.assistants.clear();
  }
}
