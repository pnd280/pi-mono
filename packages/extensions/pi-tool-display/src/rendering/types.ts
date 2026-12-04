import type { ToolDefinition, ToolRenderResultOptions } from "@earendil-works/pi-coding-agent";
import type { Component } from "@earendil-works/pi-tui";

import type {
  BorrowedToolResult,
  DisplayCall,
  DisplayCode,
  DisplayGroup,
  DisplayProgress,
  ExplorationItem,
  InvocationPart,
  McpFacts,
  Outcome,
  ResultSummary,
  ToolDisplayAdapter,
  TranscriptView
} from "../contracts.ts";
import type { CallInterpretation, DisplayFailureHandler } from "../interpretation.ts";
import type { DiffViewTheme } from "./diff-view/index.ts";
import type { PreparedResult } from "./result-content.ts";

export type DisplayTheme = DiffViewTheme;

type HostContext = Parameters<NonNullable<ToolDefinition["renderCall"]>>[2];

export type DisplayContext = Omit<HostContext, "args" | "state"> & {
  args: unknown;
  state: object;
};

export type ToolDisplayRenderers = {
  renderShell: "self";
  renderCall(args: unknown, theme: DisplayTheme, context: DisplayContext): Component;
  renderResult(
    result: BorrowedToolResult,
    options: ToolRenderResultOptions,
    theme: DisplayTheme,
    context: DisplayContext
  ): Component;
};

export type DisplayBinding = {
  call: DisplayCall;
  coordinator: TranscriptView;
};

export type ToolDisplayRendererOptions = {
  showParameters?: boolean;
};

export type CardRendererOptions = ToolDisplayRendererOptions & {
  binding?: DisplayBinding;
  onFailure?: DisplayFailureHandler;
};

export type PreparedGroup = DisplayGroup & {
  readonly exploration: readonly ExplorationItem[];
  readonly interpret: (call: DisplayCall) => CallInterpretation;
};

export type MarkerColor = "muted" | "dim";

export type Projection = Readonly<{
  name: string;
  adapter: Readonly<ToolDisplayAdapter>;
  context: Readonly<DisplayContext>;
  theme: DisplayTheme;
  width: number;
  expanded: boolean;
  showParameters: boolean;
  call: DisplayCall | undefined;
  result: BorrowedToolResult | undefined;
  group: PreparedGroup | undefined;
  mcp: McpFacts | undefined;
  outcome: Outcome;
  summary: ResultSummary | undefined;
  markerColor: MarkerColor | undefined;
}>;

export type PreparedCard = Projection &
  Readonly<{
    invocation: readonly InvocationPart[] | undefined;
    code: DisplayCode | undefined;
    headingVerbs: ReturnType<NonNullable<ToolDisplayAdapter["headingVerbs"]>>;
    progress: DisplayProgress | undefined;
    preparedResult: PreparedResult;
  }>;
