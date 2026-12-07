import type { ToolInfo } from "@earendil-works/pi-coding-agent";
import type { CodeSelectionRange } from "@pi-mono/libs/tui/components/code-highlight";
import type { OutputText } from "@pi-mono/utils/output-text";
import { z } from "zod";

import type { MutationPatch } from "./file-mutations/index.ts";
import type { AdapterEvaluator, CallInterpretation } from "./interpretation.ts";

export type ToolFamily = "read" | "search" | "list" | "shell" | "edit" | "write" | "invocation";

export type CallReference = {
  readonly messageEntryId?: string | undefined;
  readonly messageTimestamp: number;
  readonly contentIndex: number;
  readonly toolCallId: string;
};

export type Lifecycle = "preparing" | "queued" | "executing" | "complete" | "unavailable";

export const pendingLifecycles: ReadonlySet<Lifecycle> = new Set([
  "preparing",
  "queued",
  "executing"
]);

export type NativeSettings = {
  cwd: string;
  shellPath?: string | undefined;
  commandPrefix?: string | undefined;
};

export type Outcome = "success" | "failure" | "cancelled" | "unavailable";

export type OperationFact = {
  readonly kind: "operation";
  readonly outcome: Outcome;
  readonly exitCode?: number | null | undefined;
  readonly timedOut?: boolean | undefined;
};

export type ChangeUnavailableReason = Exclude<MutationPatch["status"], "ready">;

export type ChangeFact = {
  readonly kind: "change";
  readonly change: "creation" | "modification";
} & (
  | { readonly patch: string; readonly unavailable?: undefined }
  | { readonly patch?: undefined; readonly unavailable: ChangeUnavailableReason }
);

export type SavedOutputFact = {
  readonly kind: "saved-output";
  readonly path: string;
};

export type CancellationFact = {
  readonly kind: "cancellation";
};

export type DisplayFact = OperationFact | ChangeFact | SavedOutputFact | CancellationFact;

export type ChangedLines = { readonly added: number; readonly removed: number };

export type NestedChange = {
  readonly path?: string;
  readonly created: boolean;
  readonly outcome: Outcome;
  readonly lines?: ChangedLines;
};

export type NestedFact = {
  readonly path?: string;
  readonly created?: boolean;
  readonly lines?: ChangedLines;
  readonly applied?: boolean;
};

type DeepReadonly<Value> = Value extends readonly (infer Item)[]
  ? readonly DeepReadonly<Item>[]
  : Value extends object
    ? { readonly [Key in keyof Value]: DeepReadonly<Value[Key]> }
    : Value;

export const toolResultSchema = z.object({
  content: z.array(
    z.discriminatedUnion("type", [
      z.object({ type: z.literal("text"), text: z.string() }),
      z.object({ type: z.literal("image"), data: z.string(), mimeType: z.string() })
    ])
  ),
  details: z.unknown().optional()
});

export type ToolResult = z.infer<typeof toolResultSchema>;

export type BorrowedToolResult = DeepReadonly<ToolResult>;

export type SavedOutput = Readonly<Partial<OutputText>> & {
  readonly path: string;
  readonly notice?: string | undefined;
  readonly retryable?: boolean;
};

export type DisplayCall = {
  readonly key: string;
  readonly reference: CallReference;
  readonly name: string;
  readonly args: unknown;
  readonly adapter: ToolDisplayAdapter;
  readonly origin: "live" | "historical";
  readonly lifecycle: Lifecycle;
  readonly outcome: Outcome;
  readonly result?: BorrowedToolResult;
  readonly operation?: OperationFact;
  readonly cancellation?: CancellationFact;
  readonly change?: ChangeFact;
  readonly nestedChanges?: readonly NestedChange[];
  readonly durationMs?: number;
  readonly savedPath?: string;
  readonly savedOutput?: SavedOutput;
  readonly liveOutput?: Readonly<OutputText> | undefined;
  readonly expanded: boolean;
  readonly revision: number;
};

export type InvocationPart =
  | {
      kind: "value" | "path" | "range" | "pattern" | "annotation";
      text: string;
    }
  | {
      kind: "parameters";
      value: unknown;
      separated?: boolean;
    };

export type ExplorationScope = {
  kind: "file" | "directory" | "filter";
  value: string;
};

export type ExplorationItem = {
  parts: InvocationPart[];
  scope?: ExplorationScope;
};

export type DisplayGroup = {
  readonly members: readonly DisplayCall[];
  readonly expanded: boolean;
  readonly scope: ExplorationScope;
  readonly title?: string | undefined;
};

export type DisplayMode = "summary" | "compact" | "verbose";

export type DisplayRun = {
  readonly members: readonly DisplayCall[];
  readonly opened: boolean;
};

export type SummaryRole = { readonly kind: "leader" | "hidden" };

export interface TranscriptView {
  readonly calls: ReadonlyMap<string, DisplayCall>;
  readonly phase: number;
  group(call: DisplayCall): DisplayGroup | undefined;
  interpretation(call: DisplayCall): CallInterpretation;
  evaluator(call: DisplayCall): AdapterEvaluator;
}

export type ResultTextPart = {
  kind: "output" | "value" | "annotation" | "warning" | "error";
  text: string;
  selection?: readonly CodeSelectionRange[];
};

export type DisplayNotice =
  | { kind: "info" | "unavailable" | "warning"; text: string }
  | { kind: "reference"; label: string; value: string };

export type ResultSummary = {
  text: string;
  preserveOutput?: boolean;
  neutral?: boolean;
};

export type ResultTextContext = {
  result: BorrowedToolResult;
  contentIndex: number;
  isError: boolean;
  isPartial: boolean;
  isCancelled: boolean;
  expanded: boolean;
  hasImages?: boolean;
};

export type DisplayCode = {
  text: string;
  language: string;
};

export type NestedCall = {
  name: string;
  args?: string | undefined;
  status: "running" | "success" | "failure" | "cancelled";
  durationMs?: number | undefined;
  cost?: number | undefined;
  error?: string | undefined;
};

export type HeadingVerbs = {
  action: string;
  pending: string;
  complete: string;
};

export type DisplayAction = { event: string; data: Readonly<Record<string, string>> };

export type DisplayProgressStatus = {
  glyph?: string;
  text?: string;
  tone: "active" | "success" | "failure" | "cancelled" | "returned";
};

export type DisplayProgress = {
  label: string;
  description: string;
  identity: string;
  status?: DisplayProgressStatus;
  startedAt?: number;
  endedAt?: number;
  secondary: string;
  fields: readonly (
    | { label: string; value: string }
    | { label: string; items: readonly string[] }
  )[];
  prompt?: string;
  resultPreview?: boolean;
};

export type McpFacts = {
  server: string;
  tool: string;
  content: ({ type: "text"; text: string } | { type: "media"; mimeType: string })[];
};

export type SummaryItemContext = {
  result: BorrowedToolResult | undefined;
  change: ChangeFact | undefined;
  cwd: string;
};

export type SummaryItem = {
  category: string;
  identity?: string;
  path?: string;
};

export type SummaryCategory = {
  id: string;
  count: { one: string; other: string };
};

export type SummaryNotice = {
  readonly category: SummaryCategory;
  readonly identity: string;
};

export type ToolDisplayAdapter = {
  id: string;
  family: ToolFamily;
  alwaysShowParameters?: boolean;
  supports?(args: unknown, result: BorrowedToolResult): boolean;
  headingVerbs?(args: unknown): HeadingVerbs | undefined;
  invocation?(args: unknown, result?: BorrowedToolResult): InvocationPart[];
  code?(args: unknown): DisplayCode | undefined;
  nestedCalls?(result: BorrowedToolResult): readonly NestedCall[] | undefined;
  exploration?(args: unknown, result?: BorrowedToolResult): ExplorationItem[] | undefined;
  groupTitle?: string;
  summary?(
    result: BorrowedToolResult,
    context: {
      args: unknown;
      outcome: Outcome;
      operation: OperationFact | undefined;
      durationMs: number | undefined;
      expanded: boolean;
    }
  ): ResultSummary | undefined;
  outcome?(result: BorrowedToolResult): Outcome | undefined;
  savedOutput?: boolean;
  patch?: boolean;
  notices?(result: BorrowedToolResult, expanded: boolean): DisplayNotice[];
  textParts?(text: string, args: unknown, context: ResultTextContext): ResultTextPart[];
  imageCaptionMimeType?(text: string): string | undefined;
  mcp?(args: unknown, result?: BorrowedToolResult): McpFacts | undefined;
  omitFromSummary?: boolean;
  progress?(args: unknown, result?: BorrowedToolResult): DisplayProgress | undefined;
  action?(args: unknown, result?: BorrowedToolResult): DisplayAction | undefined;
  summaryItems?(args: unknown, context: SummaryItemContext): readonly SummaryItem[] | undefined;
  summaryCategories?: readonly SummaryCategory[];
};

export type ToolDisplayAdapterResolver = (
  tool: ToolInfo | undefined
) => ToolDisplayAdapter | undefined;

export function callKey(runtime: string, reference: CallReference): string {
  return JSON.stringify([
    runtime,
    reference.messageTimestamp,
    reference.contentIndex,
    reference.toolCallId
  ]);
}

export function isLive(call: DisplayCall): boolean {
  return call.origin === "live" && pendingLifecycles.has(call.lifecycle);
}

export function isCancelled(call: DisplayCall): boolean {
  return (
    !!call.cancellation || call.outcome === "cancelled" || call.operation?.outcome === "cancelled"
  );
}
