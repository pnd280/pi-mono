import type { CodeSelectionRange } from "@pi-mono/libs/tui/components/code-highlight";
import { readImageCaption } from "pi-read/result";

import type {
  BorrowedToolResult,
  DisplayNotice,
  ExplorationItem,
  InvocationPart,
  ResultTextContext,
  ResultTextPart,
  SummaryItem,
  ToolDisplayAdapter
} from "../../contracts.ts";
import { invocationParts } from "../../invocation.ts";
import { pathSummaryItem } from "../../run-summary.ts";
import { nativeFilePath } from "./invocation.ts";
import {
  nativeReadDiagnostics,
  nativeResultNotices,
  nativeResultParts
} from "./result-presentation.ts";

export function readSummaryItems(path: string | undefined, cwd: string): SummaryItem[] | undefined {
  return path === undefined ? undefined : [pathSummaryItem("read", path, cwd)];
}

export function readExploration(parts: InvocationPart[], path: string): ExplorationItem[] {
  return [{ parts, scope: { kind: "file", value: path } }];
}

export function readNotices(result: BorrowedToolResult, expanded: boolean): DisplayNotice[] {
  return [
    ...nativeResultNotices(result.details, expanded),
    ...(expanded ? [] : nativeReadDiagnostics(result))
  ];
}

export function readTextParts(
  text: string,
  context: ResultTextContext,
  highlight?: (source: string) => readonly CodeSelectionRange[]
): ResultTextPart[] {
  const complete = !context.isError && !context.isPartial && !context.isCancelled;

  return nativeResultParts("read", text, {}, context, complete ? highlight : undefined);
}

export function readImageCaptionMimeType(text: string): string | undefined {
  return readImageCaption(text)?.mimeType;
}

export const nativeReadAdapter: ToolDisplayAdapter = {
  id: "pi:read",
  family: "read",
  invocation: (args) => invocationParts("read", args, "read"),
  summaryItems: (args, { cwd }) => readSummaryItems(nativeFilePath(args), cwd),
  notices: readNotices,
  textParts: (text, _args, context) => readTextParts(text, context),
  imageCaptionMimeType: readImageCaptionMimeType,
  exploration(args) {
    const path = nativeFilePath(args);

    return path === undefined
      ? undefined
      : readExploration(invocationParts("read", args, "read"), path);
  }
};
