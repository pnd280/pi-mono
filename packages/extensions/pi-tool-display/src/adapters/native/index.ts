import { formatDuration } from "@pi-mono/libs/tui/duration";
import { z } from "zod";

import type { ToolDisplayAdapter, ToolFamily } from "../../contracts.ts";
import { pathSummaryItem, writeCategory } from "../../run-summary.ts";
import { nativeFilePath, nativeInvocationParts, normalizeNativePathSpaces } from "./invocation.ts";
import { nativeReadAdapter } from "./read.ts";
import { nativeResultParts, nativeResultNotices } from "./result-presentation.ts";

const directoryArgsSchema = z.object({
  path: z.string().transform(normalizeNativePathSpaces).optional()
});
const searchArgsSchema = directoryArgsSchema.extend({ pattern: z.string() });

const nativeFamilies = {
  read: "read",
  grep: "search",
  find: "search",
  ls: "list",
  bash: "shell",
  powershell: "shell",
  edit: "edit",
  write: "write"
} satisfies Readonly<Record<string, ToolFamily>>;

export type NativeToolName = keyof typeof nativeFamilies;

function createNativeAdapter(name: NativeToolName): ToolDisplayAdapter {
  const family = nativeFamilies[name];
  if (family === "read") return nativeReadAdapter;

  return {
    id: `pi:${name}`,
    family,
    invocation: (args) => nativeInvocationParts(name, args, family),
    summaryItems(args, context) {
      if (family === "shell" || family === "search") return undefined;

      if (family === "list") {
        const list = directoryArgsSchema.safeParse(args);

        return list.success
          ? [pathSummaryItem(family, list.data.path || ".", context.cwd)]
          : undefined;
      }

      const path = nativeFilePath(args);
      const category = family === "write" ? writeCategory(context.change) : family;

      return path === undefined ? undefined : [pathSummaryItem(category, path, context.cwd)];
    },
    savedOutput: family === "shell",
    patch: family === "edit",
    summary(_result, { operation, durationMs }) {
      if (family !== "shell" || !operation) return undefined;
      let status = `Operation ${operation.outcome} · exit unknown`;
      if (operation.timedOut) status = "Timed out";
      else if (operation.outcome === "cancelled") status = "Cancelled";
      else if (operation.exitCode !== undefined && operation.exitCode !== null)
        status = `Exit ${operation.exitCode}`;

      return {
        text: durationMs === undefined ? status : `${status} · ${formatDuration(durationMs)}`,
        preserveOutput: true
      };
    },
    notices: (result, expanded) => nativeResultNotices(result.details, expanded),
    textParts: (text, args, context) => nativeResultParts(name, text, args, context),
    ...(family === "search" || family === "list"
      ? {
          exploration(args: unknown) {
            const directory = (
              family === "search" ? searchArgsSchema : directoryArgsSchema
            ).safeParse(args);
            if (!directory.success) return undefined;

            return [
              {
                parts: nativeInvocationParts(name, args, family),
                scope: { kind: "directory", value: directory.data.path || "." }
              }
            ];
          }
        }
      : {})
  };
}

const nativeAdapters: ReadonlyMap<string, ToolDisplayAdapter> = new Map(
  Object.keys(nativeFamilies)
    .filter((name): name is NativeToolName => Object.hasOwn(nativeFamilies, name))
    .map((name) => [name, createNativeAdapter(name)])
);

export function nativeAdapter(name: string): ToolDisplayAdapter | undefined {
  return nativeAdapters.get(name);
}
