import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { lazyImport } from "@pi-mono/libs/lazy-import";
import { containsPath, expandHomePath, windowsDrivePath } from "@pi-mono/utils/paths";
import { z } from "zod";

import type { PathHint } from "./bash.ts";
import { alternatives, globRoot, hasGlob } from "./scope-globs.ts";
import { instructionNames } from "./storage.ts";

const loadBash = lazyImport(() => import("./bash.ts"));

export type Invocation = {
  toolCallId: string;
  callEntryId?: string;
  parentToolCallId?: string;
  toolName: string;
  input: unknown;
};

type Scope = {
  directories: string[];
  reads: string[];
};

const text = z.string().max(65536).nullish();
const inputSchema = z.object({ path: text, pattern: text, glob: text, command: text });

export function nestedPath(cwd: string, target: string): boolean {
  return containsPath(cwd, target) && path.relative(cwd, target) !== "";
}

function resolveInput(value: string, base: string, expandHome = true): string {
  return path.resolve(base, expandHome ? expandHomePath(value, homedir()) : value);
}

function nativePath(value: string | null | undefined): string | undefined {
  if (value == null) return undefined;
  let normalized = value.replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, " ").replace(/^@/, "");
  if (process.platform === "win32") normalized = windowsDrivePath(normalized);

  return normalized.startsWith("file://") ? fileURLToPath(normalized) : normalized;
}

async function hints({ toolName, input: raw }: Invocation, cwd: string): Promise<PathHint[]> {
  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success) return [];
  const input = parsed.data;
  const output: PathHint[] = [];
  const searchPath = nativePath(input.path);
  const base = resolveInput(searchPath ?? ".", cwd);

  const add = (
    value: string | null | undefined,
    hint: Pick<PathHint, "kind" | "read"> & Partial<Pick<PathHint, "cwd" | "pattern">>
  ) => {
    if (value) output.push({ value, cwd, pattern: false, ...hint });
  };

  switch (toolName) {
    case "ls":
    case "find":
      add(searchPath, { kind: "directory", read: false });
      if (toolName === "find" && input.pattern?.includes("/"))
        add(input.pattern, { kind: "auto", read: false, pattern: true, cwd: base });
      break;

    case "read":
    case "grep":
      add(searchPath, { kind: "auto", read: true });
      if (toolName === "grep" && input.glob?.includes("/") && !input.glob.startsWith("!"))
        add(input.glob, { kind: "auto", read: true, pattern: true, cwd: base });
      break;

    case "bash": {
      const { bashHints } = await loadBash();

      return bashHints(input.command ?? "", { cwd, home: homedir() });
    }
  }

  return output;
}

export async function inferScope(invocation: Invocation, cwd: string): Promise<Scope> {
  const directories = new Set<string>();
  const reads = new Set<string>();

  for (const hint of await hints(invocation, cwd)) {
    const expressions = hint.pattern ? alternatives(hint.value) : [hint.value];

    for (const expression of expressions) {
      let value = expression;
      let directory = hint.kind === "directory" || expression.endsWith("/");
      const glob = hint.pattern && hasGlob(expression);

      if (glob) {
        const root = globRoot(expression);
        if (!root) continue;
        value = root;
        directory = true;
      }

      const absolute = resolveInput(value, hint.cwd, hint.expandHome !== false);
      if (!nestedPath(cwd, absolute)) continue;

      try {
        directory = (await stat(absolute)).isDirectory();
      } catch {}

      if (
        !directory &&
        !glob &&
        nestedPath(cwd, path.dirname(absolute)) &&
        hint.read &&
        !invocation.parentToolCallId &&
        instructionNames.includes(path.basename(absolute))
      )
        reads.add(absolute);

      let ancestor = directory ? absolute : path.dirname(absolute);

      while (nestedPath(cwd, ancestor)) {
        directories.add(ancestor);
        ancestor = path.dirname(ancestor);
      }
    }
  }

  return { directories: [...directories], reads: [...reads] };
}

export function sortDirectories(directories: Iterable<string>): string[] {
  return [...new Set(directories)].sort(
    (a, b) => a.split(path.sep).length - b.split(path.sep).length || a.localeCompare(b)
  );
}
