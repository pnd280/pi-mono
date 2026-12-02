import type { AgentToolResult, ExtensionAPI } from "@earendil-works/pi-coding-agent";

import type {
  ChangeFact,
  DisplayCall,
  DisplayFact,
  NestedFact,
  OperationFact,
  Outcome
} from "../contracts.ts";
import { creationPatch, parseRetainedPatch, sameRetainedHunks } from "../diff.ts";
import { record } from "../values.ts";
import type { TranscriptCoordinator } from "./coordinator.ts";
import { recordKey, type DisplayHistory } from "./history.ts";
import { CALL_TYPE, MAX_RECORD_BYTES, parseCallRecord, type CallRecord } from "./metadata.ts";
import {
  NESTED_CHANGE_ADAPTERS,
  nestedRecord,
  piNestedCalls,
  recordedNestedFacts
} from "./nested-changes.ts";

const OBSERVED_ADAPTERS = new Set(["pi:bash", "pi:powershell", "pi:edit", "pi:write"]);

type ObservedCall = { operation?: OperationFact; change?: ChangeFact };

type RecordedChange = CallRecord["change"];

function contentArgument(args: unknown): string | undefined {
  const content = record(args).content;

  return typeof content === "string" ? content : undefined;
}

function recordedChange(
  call: DisplayCall,
  change: ChangeFact | undefined,
  result: AgentToolResult<unknown>,
  outcome: Outcome
): RecordedChange {
  if (!change) return undefined;
  const supplied = outcome === "success" ? record(result.details).patch : undefined;

  if (call.adapter.family === "edit" && typeof supplied === "string") {
    const replaced = change.unavailable
      ? parseRetainedPatch(supplied) !== undefined
      : sameRetainedHunks(supplied, change.patch);
    if (replaced) return undefined;
  }

  if (change.unavailable) return { kind: change.change, unavailable: change.unavailable };
  const content = contentArgument(call.args);
  if (
    call.adapter.family === "write" &&
    change.change === "creation" &&
    content !== undefined &&
    sameRetainedHunks(creationPatch(content), change.patch)
  )
    return { kind: "creation" };

  return { kind: change.change, patch: change.patch };
}

type OperationRecord = Pick<
  CallRecord,
  "cancelled" | "operation" | "outcome" | "exitCode" | "timedOut" | "applied"
>;

function derivedOperation(
  family: DisplayCall["adapter"]["family"],
  published: Outcome,
  recorded: OperationRecord
): Pick<OperationFact, "outcome" | "exitCode" | "timedOut"> {
  const { exitCode, timedOut } = recorded;
  let outcome: Outcome =
    recorded.outcome !== "failure" && (published === "success" || recorded.applied)
      ? "success"
      : "failure";

  if (family === "shell") {
    if (exitCode === null) outcome = "unavailable";
    else if (exitCode !== undefined) outcome = exitCode === 0 ? "success" : "failure";
    else if (timedOut) outcome = "failure";
    else if (recorded.cancelled && recorded.outcome !== "failure") outcome = "cancelled";
  }

  let code = exitCode;
  if (code === undefined && family === "shell" && outcome === "success") code = 0;

  return {
    outcome,
    ...(code === undefined ? {} : { exitCode: code }),
    ...(timedOut ? { timedOut } : {})
  };
}

function addOperationFacts(
  family: DisplayCall["adapter"]["family"],
  operation: OperationFact,
  published: Outcome,
  facts: OperationRecord
): void {
  const differs = (field: "outcome" | "exitCode", value: unknown) =>
    derivedOperation(family, published, facts)[field] !== value;
  const { exitCode } = operation;
  if (exitCode !== undefined && differs("exitCode", exitCode)) facts.exitCode = exitCode;
  if (
    (family === "edit" || family === "write") &&
    operation.outcome === "success" &&
    differs("outcome", "success")
  )
    facts.applied = true;
  if (!facts.outcome && operation.outcome === "failure" && differs("outcome", "failure"))
    facts.outcome = "failure";
}

function recordedFacts(
  call: DisplayCall,
  observed: ObservedCall | undefined,
  result: AgentToolResult<unknown>,
  published: Outcome,
  cancelled: boolean
): Omit<CallRecord, "entry" | "toolCallId"> | undefined {
  const operation = observed?.operation;
  const change = recordedChange(call, observed?.change, result, published);
  const facts: OperationRecord = {
    ...(cancelled || operation?.outcome === "cancelled" ? { cancelled: true as const } : {}),
    ...(operation?.timedOut ? { timedOut: true as const } : {})
  };

  if (operation) {
    facts.operation = true;
    addOperationFacts(call.adapter.family, operation, published, facts);
  }

  const record = { ...facts, ...(change ? { change } : {}) };

  return Object.keys(record).length ? record : undefined;
}

function replayedChange(call: DisplayCall, change: RecordedChange): ChangeFact | undefined {
  if (!change) return undefined;
  if (change.unavailable)
    return { kind: "change", change: change.kind, unavailable: change.unavailable };
  const content = contentArgument(call.args);
  const patch = change.patch ?? (content === undefined ? undefined : creationPatch(content));

  return patch === undefined ? undefined : { kind: "change", change: change.kind, patch };
}

function replayedOperation(
  call: DisplayCall,
  recorded: CallRecord | undefined
): OperationFact | undefined {
  if (!recorded?.operation) return undefined;

  return { kind: "operation", ...derivedOperation(call.adapter.family, call.outcome, recorded) };
}

export type SavedCallsOptions = {
  coordinator: TranscriptCoordinator;
  history: DisplayHistory;
  append?: ExtensionAPI["appendEntry"] | undefined;
  warn(message: string): void;
  savedPaths?: Map<string, string> | undefined;
};

export class SavedCalls {
  private observed = new Map<DisplayCall, ObservedCall>();
  private ended = new Map<DisplayCall, Outcome>();
  private nested = new WeakMap<DisplayCall, Map<string, NestedFact>>();
  private finished = new WeakSet<DisplayCall>();
  private warned = new Set<string>();

  constructor(private options: SavedCallsOptions) {}

  observe(call: DisplayCall): void {
    this.sourceEntry(call);
    this.observed.set(call, this.observed.get(call) ?? {});
  }

  fact(call: DisplayCall, fact: DisplayFact): void {
    this.options.coordinator.fact(call, fact);
    const observed = this.observed.get(call);
    if (!observed) return;
    if (fact.kind === "operation") observed.operation = fact;
    if (fact.kind === "change") observed.change = fact;
  }

  nestedFact(call: DisplayCall, key: string, fact: NestedFact): void {
    if (call.origin !== "live" || this.finished.has(call)) return;
    const facts = this.nested.get(call) ?? new Map<string, NestedFact>();
    facts.set(key, fact);
    this.nested.set(call, facts);
  }

  nestedFacts(call: DisplayCall): ReadonlyMap<string, NestedFact> {
    if (call.origin === "live") return this.nested.get(call) ?? new Map();
    const { messageEntryId: entry, toolCallId } = call.reference;

    return recordedNestedFacts(
      entry ? this.options.history.callRecord(entry, toolCallId)?.nested : undefined
    );
  }

  end(call: DisplayCall, outcome: Outcome): void {
    if (call.origin === "live") this.ended.set(call, outcome);
  }

  finish(call: DisplayCall, result: AgentToolResult<unknown>, published: Outcome): void {
    if (call.origin !== "live") return;
    this.finished.add(call);
    const observed = this.observed.get(call);
    const ended = this.ended.get(call);
    this.observed.delete(call);
    this.ended.delete(call);
    const entry = this.sourceEntry(call);
    if (!entry) return;
    if (call.savedPath)
      this.options.savedPaths?.set(recordKey(entry, call.reference.toolCallId), call.savedPath);
    const { append } = this.options;
    if (!append) return;
    const { toolCallId } = call.reference;
    const nested = NESTED_CHANGE_ADAPTERS.has(call.adapter.id)
      ? nestedRecord(piNestedCalls(result, toolCallId), this.nested.get(call) ?? new Map())
      : undefined;
    const facts = {
      ...recordedFacts(call, observed, result, published, (ended ?? published) === "cancelled"),
      ...(nested ? { nested } : {})
    };
    if (!Object.keys(facts).length) return;
    const value = { entry, toolCallId, ...facts };
    if (parseCallRecord(value)) this.appendRecord(CALL_TYPE, value);
    else
      this.warn(
        `call record not saved: it exceeds ${MAX_RECORD_BYTES / 1024} KiB or fails validation.`
      );
  }

  replay(call: DisplayCall): void {
    if (call.origin !== "historical") return;
    const { coordinator, history } = this.options;
    const { messageEntryId: entry, toolCallId } = call.reference;
    if (!entry) return;
    const recorded = history.callRecord(entry, toolCallId);
    if (recorded?.cancelled) coordinator.fact(call, { kind: "cancellation" });
    if (!OBSERVED_ADAPTERS.has(call.adapter.id)) return;
    const path = this.options.savedPaths?.get(recordKey(entry, toolCallId));
    if (path) coordinator.fact(call, { kind: "saved-output", path });
    const change = replayedChange(call, recorded?.change);
    if (change) coordinator.fact(call, change);
    const operation = replayedOperation(call, recorded);
    if (operation) coordinator.fact(call, operation);
  }

  private sourceEntry(call: DisplayCall): string | undefined {
    const { messageTimestamp, contentIndex, toolCallId } = call.reference;
    const source = this.options.history.messageEntry(messageTimestamp, contentIndex, toolCallId);
    if (source) this.options.coordinator.setReferenceEntry(call, source);

    return source;
  }

  private appendRecord(type: string, data: object) {
    try {
      this.options.append?.(type, data);
    } catch {
      this.warn("call record not saved: the session write failed.");
    }
  }

  private warn(message: string): void {
    if (this.warned.has(message)) return;
    this.warned.add(message);
    this.options.warn(message);
  }
}
