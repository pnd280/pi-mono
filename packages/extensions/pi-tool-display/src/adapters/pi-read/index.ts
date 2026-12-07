import type { ToolInfo } from "@earendil-works/pi-coding-agent";
import {
  interpretReadResult,
  retainedSelectionSchema,
  selectionLabel,
  windowArgumentSchema
} from "pi-read/result";
import { z } from "zod";

import {
  toolResultSchema,
  type BorrowedToolResult,
  type InvocationPart,
  type ResultTextPart,
  type ToolDisplayAdapter
} from "../../contracts.ts";
import { nativeInvocationParts, normalizeNativePathSpaces } from "../native/invocation.ts";
import {
  readExploration,
  readImageCaptionMimeType,
  readNotices,
  readSummaryItems,
  readTextParts
} from "../native/read.ts";
import { registeredBy } from "../provenance.ts";

function optionalArgument<T extends z.ZodType>(schema: T) {
  return z.preprocess((value) => (value === null ? undefined : value), schema.optional());
}

const argsSchema = z.object({
  path: z.string().min(1),
  offset: optionalArgument(windowArgumentSchema),
  limit: optionalArgument(windowArgumentSchema),
  selection: z.unknown().optional()
});

const rawSelectionSchema = optionalArgument(retainedSelectionSchema);

function parseArgs(args: unknown) {
  const input = argsSchema.safeParse(args).data;
  if (!input) return undefined;
  const selection = rawSelectionSchema.safeParse(input.selection);

  return { ...input, selection: selection.data, selectionValid: selection.success };
}

const coordinate = z.object({ type: z.literal("integer") });

const parametersSchema = z.object({
  type: z.literal("object"),
  required: z.tuple([z.literal("path")]),
  properties: z.object({
    path: z.object({ type: z.literal("string") }),
    offset: z.object({ type: z.literal("number") }),
    limit: z.object({ type: z.literal("number") }),
    selection: z.object({
      type: z.literal("object"),
      additionalProperties: z.literal(false),
      required: z.tuple([z.literal("startLine")]),
      properties: z.object({
        startLine: coordinate,
        startColumn: coordinate,
        endLine: coordinate,
        endColumn: coordinate
      })
    })
  })
});

function interpret(args: unknown, result: BorrowedToolResult) {
  const input = parseArgs(args);
  if (!input || !toolResultSchema.safeParse(result).success) return undefined;
  const interpreted = interpretReadResult(result, input);

  return interpreted.valid && (interpreted.preview.kind === "valid" || input.selectionValid)
    ? interpreted
    : undefined;
}

function invocation(args: unknown, result?: BorrowedToolResult): InvocationPart[] {
  const input = parseArgs(args);
  const parts = nativeInvocationParts("read", input ?? args, "read");
  const interpreted = result && interpret(args, result);
  const selection = interpreted ? interpreted.selection : input?.selection;
  if (selection)
    parts.push({ kind: "annotation", text: ` · selection ${selectionLabel(selection)}` });

  return parts;
}

export const selectiveReadDisplayAdapter: ToolDisplayAdapter = {
  id: "pi-read:read",
  family: "read",
  supports: (args, result) => interpret(args, result) !== undefined,
  invocation,
  summaryItems(args, { cwd }) {
    const path = argsSchema.safeParse(args).data?.path;

    return readSummaryItems(path === undefined ? undefined : normalizeNativePathSpaces(path), cwd);
  },
  exploration(args, result) {
    const path = argsSchema.safeParse(args).data?.path;
    if (path === undefined) return undefined;

    return readExploration(invocation(args, result), normalizeNativePathSpaces(path));
  },
  notices(result, expanded) {
    const interpreted = interpretReadResult(result);

    return readNotices({ ...result, content: interpreted.sourceContent }, expanded);
  },
  imageCaptionMimeType: readImageCaptionMimeType,
  textParts(text, args, context): ResultTextPart[] {
    const interpreted = interpret(args, context.result);
    if (!interpreted) return [{ kind: context.isError ? "error" : "output", text }];
    if (
      interpreted.preview.kind === "valid" &&
      context.contentIndex === interpreted.preview.contentIndex
    )
      return [];
    const selection = interpreted.selection;
    const block = interpreted.blocks[context.contentIndex];

    return readTextParts(
      text,
      context,
      selection && block ? (source) => block.highlight(source, selection) : undefined
    );
  }
};

export function piSelectiveReadAdapter(tool: ToolInfo | undefined): ToolDisplayAdapter | undefined {
  return tool?.name === "read" &&
    registeredBy(tool, "pi-read") &&
    parametersSchema.safeParse(tool.parameters).success
    ? selectiveReadDisplayAdapter
    : undefined;
}
