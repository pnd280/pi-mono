import type { SessionEntry, SessionManager } from "@earendil-works/pi-coding-agent";

import { record } from "../values.ts";
import { CALL_TYPE, parseCallRecord, type CallRecord } from "./metadata.ts";

export function recordKey(entry: string, toolCallId: string): string {
  return JSON.stringify([entry, toolCallId]);
}

export type HistorySource = Pick<SessionManager, "getBranch" | "getLeafId" | "getEntry">;

export class DisplayHistory {
  private messageEntries = new Map<number, Map<string, string>>();
  private records = new Map<string, { data: unknown; parsed?: [CallRecord | undefined] }>();
  private indexedLeaf: string | null | undefined;

  constructor(private source: HistorySource) {}

  private index(entry: SessionEntry): void {
    if (entry.type === "custom" && entry.customType === CALL_TYPE) {
      const data = record(entry.data);

      if (typeof data.entry === "string" && typeof data.toolCallId === "string") {
        this.records.set(recordKey(data.entry, data.toolCallId), { data: entry.data });
      }
    }

    if (entry.type !== "message") return;
    const message = entry.message;
    if (message.role !== "assistant") return;
    const content: unknown = message.content;
    if (!Array.isArray(content)) return;
    const entries = this.messageEntries.get(message.timestamp) ?? new Map<string, string>();

    for (const [index, content] of message.content.entries()) {
      if (content.type !== "toolCall") continue;
      entries.set(JSON.stringify([index, content.id]), entry.id);
    }

    this.messageEntries.set(message.timestamp, entries);
  }

  private sync(): void {
    if (this.indexedLeaf === undefined) {
      for (const entry of this.source.getBranch()) this.index(entry);
      this.indexedLeaf = this.source.getLeafId();

      return;
    }

    const leaf = this.source.getLeafId();
    if (leaf === this.indexedLeaf) return;
    const added: SessionEntry[] = [];
    let id = leaf;

    while (id && id !== this.indexedLeaf) {
      const entry = this.source.getEntry(id);
      if (!entry) break;
      added.push(entry);
      id = entry.parentId;
    }

    if (id !== this.indexedLeaf) {
      this.messageEntries.clear();
      this.records.clear();
    }

    for (const entry of added.reverse()) this.index(entry);
    this.indexedLeaf = leaf;
  }

  messageEntry(timestamp: number, contentIndex: number, toolCallId: string): string | undefined {
    this.sync();

    return this.messageEntries.get(timestamp)?.get(JSON.stringify([contentIndex, toolCallId]));
  }

  callRecord(entry: string, toolCallId: string): CallRecord | undefined {
    this.sync();
    const stored = this.records.get(recordKey(entry, toolCallId));
    if (stored) stored.parsed ??= [parseCallRecord(stored.data)];

    return stored?.parsed?.[0];
  }
}
