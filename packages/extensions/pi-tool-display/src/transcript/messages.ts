import { nestedMessage } from "../adapters/pi-nested-instructions/notices.ts";
import { toolResultSchema, type Outcome, type ToolResult } from "../contracts.ts";
import { record, stringField } from "../values.ts";
import type { AssistantCall, TranscriptMessage } from "./session.ts";

function isToolResult(value: unknown): value is ToolResult {
  return toolResultSchema.safeParse(value).success;
}

export function hostToolResult(value: unknown): ToolResult {
  return isToolResult(value) ? value : { ...record(value), content: [] };
}

export function executionOutcome(isError: boolean, signal?: AbortSignal): Outcome {
  if (!isError) return "success";

  return signal?.aborted ? "cancelled" : "failure";
}

export function validDuration(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function toolResult(value: Record<string, unknown>, input: unknown): TranscriptMessage {
  return {
    kind: "result",
    id: String(value.toolCallId),
    name: String(value.toolName),
    result: hostToolResult(input),
    outcome: executionOutcome(value.isError === true),
    ...(validDuration(value.durationMs) ? { durationMs: value.durationMs } : {})
  };
}

function assistantCall(block: unknown, index: number): AssistantCall | undefined {
  const content = record(block);

  return content.type === "toolCall"
    ? { index, id: String(content.id), name: String(content.name), args: content.arguments }
    : undefined;
}

function assistantInterruption(
  value: Record<string, unknown>
): Extract<TranscriptMessage, { kind: "assistant" }>["interruption"] {
  if (value.stopReason === "aborted") return { outcome: "cancelled", text: "Operation aborted" };
  if (value.stopReason === "error")
    return { outcome: "failure", text: stringField(value.errorMessage) || "Error" };

  return undefined;
}

function hasAssistantBoundary(
  value: Record<string, unknown>,
  content: readonly unknown[]
): boolean {
  if (value.stopReason === "length") return true;
  if (
    (value.stopReason === "aborted" || value.stopReason === "error") &&
    !content.some((block) => record(block).type === "toolCall")
  )
    return true;

  return content.some((block) => {
    const value = record(block);

    return value.type === "text" && typeof value.text === "string" && value.text.trim().length > 0;
  });
}

const sources = new WeakMap<object, object>();

export class TranscriptMessages {
  private timestamp: number | undefined;
  private indexedContent = 0;
  private source: object = {};

  constructor(private readonly ownNotices = false) {}

  read(
    input: unknown,
    updatedContentIndex?: number,
    continued = false
  ): TranscriptMessage | undefined {
    const value = record(input);
    if (value.role === "system" || value.type === "usage" || value.type === "custom") return;
    if (value.role === "custom" && value.display === false) return;
    const nested = this.ownNotices ? nestedMessage(input) : undefined;
    if (nested)
      return {
        kind: "notice",
        id: JSON.stringify([value.timestamp, value.details]),
        notice: nested.summary
      };
    if (value.role === "toolResult") return toolResult(value, input);
    if (value.role !== "assistant" || !Array.isArray(value.content)) return { kind: "boundary" };

    return this.assistant(value, value.content, updatedContentIndex, continued);
  }

  private assistant(
    value: Record<string, unknown>,
    content: readonly unknown[],
    updatedContentIndex: number | undefined,
    continued: boolean
  ): TranscriptMessage {
    const interruption = assistantInterruption(value);
    const timestamp = Number(value.timestamp);
    const same = continued && timestamp === this.timestamp;
    if (!same) this.source = sources.get(value) ?? {};
    sources.set(value, this.source);
    const start = updatedContentIndex === undefined || !same ? 0 : this.indexedContent;
    const calls: AssistantCall[] = [];

    if (updatedContentIndex !== undefined && updatedContentIndex < start) {
      const call = assistantCall(content[updatedContentIndex], updatedContentIndex);
      if (call) calls.push(call);
    }

    for (let index = start; index < content.length; index++) {
      const call = assistantCall(content[index], index);
      if (call) calls.push(call);
    }

    this.timestamp = timestamp;
    this.indexedContent = content.length;

    return {
      kind: "assistant",
      source: this.source,
      timestamp,
      calls,
      boundary: hasAssistantBoundary(value, content),
      ...(interruption ? { interruption } : {})
    };
  }
}
