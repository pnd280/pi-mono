import { z } from "zod";

const hunkRangeSchema = z
  .object({
    start: z.int().nonnegative(),
    count: z.int().nonnegative(),
    end: z.int().nonnegative()
  })
  .refine(({ start, count }) => count === 0 || start !== 0);

export type PatchLine = {
  kind: "added" | "removed" | "context";
  text: string;
  oldLine?: number;
  newLine?: number;
  noNewline?: true;
};

type PatchHunk = {
  lines: PatchLine[];
};

export type ParsedPatch = {
  hunks: PatchHunk[];
  added: number;
  removed: number;
};

type Hunk = PatchHunk & {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
};

const hunkHeader = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

function headerEnd(lines: readonly string[]): number | undefined {
  for (const [index, line] of lines.entries()) {
    if (line.startsWith("Binary files ") && line.endsWith("differ")) return undefined;
    if (line.startsWith("+++ "))
      return lines[index - 1]?.startsWith("--- ") ? index + 1 : undefined;
  }

  return undefined;
}

function readHunks(lines: readonly string[], start: number): Hunk[] | undefined {
  const hunks: Hunk[] = [];
  let index = start;

  while (index < lines.length) {
    const match = hunkHeader.exec(lines[index] ?? "");
    if (!match) return undefined;
    const hunk: Hunk = {
      oldStart: Number(match[1]),
      oldCount: Number(match[2] ?? 1),
      newStart: Number(match[3]),
      newCount: Number(match[4] ?? 1),
      lines: []
    };
    let oldLine = hunk.oldStart,
      newLine = hunk.newStart;

    for (index++; index < lines.length; index++) {
      const line = lines[index] ?? "";
      const text = line.slice(1);

      if (line.startsWith("\\")) {
        const previous = hunk.lines.at(-1);
        if (!previous) return undefined;
        previous.noNewline = true;
      } else if (line.startsWith("+")) hunk.lines.push({ kind: "added", text, newLine: newLine++ });
      else if (line.startsWith("-")) hunk.lines.push({ kind: "removed", text, oldLine: oldLine++ });
      else if (line === "" || line.startsWith(" "))
        hunk.lines.push({ kind: "context", text, oldLine: oldLine++, newLine: newLine++ });
      else break;
    }

    if (!hunk.lines.length) return undefined;
    hunks.push(hunk);
  }

  return hunks;
}

function validHunk({ oldStart, oldCount, newStart, newCount, lines }: Hunk): boolean {
  for (const [start, count] of [
    [oldStart, oldCount],
    [newStart, newCount]
  ] as const) {
    if (!hunkRangeSchema.safeParse({ start, count, end: start + count }).success) return false;
  }

  return (
    lines.some((line) => line.kind !== "context") &&
    lines.filter((line) => line.kind !== "added").length === oldCount &&
    lines.filter((line) => line.kind !== "removed").length === newCount
  );
}

function hunkRange(start: number, count: number): { start: number; end: number } {
  const first = count === 0 ? start : start - 1;

  return { start: first, end: first + count };
}

function validHunks(hunks: readonly Hunk[]): boolean {
  let oldEnd = 0,
    newEnd = 0;

  for (const hunk of hunks) {
    if (!validHunk(hunk)) return false;
    const oldRange = hunkRange(hunk.oldStart, hunk.oldCount);
    const newRange = hunkRange(hunk.newStart, hunk.newCount);
    if (oldRange.start < oldEnd || newRange.start < newEnd) return false;
    oldEnd = oldRange.end;
    newEnd = newRange.end;
  }

  return true;
}

export function parsePatch(patch: string, maxBytes: number): ParsedPatch | undefined {
  if (Buffer.byteLength(patch) > maxBytes) return undefined;
  const normalized = patch.replaceAll("\r\n", "\n").replace(/\n+$/, "");
  const lines = normalized.split("\n");
  if (lines.some((line) => line.startsWith("\\") && line !== "\\ No newline at end of file"))
    return undefined;
  if (/^--- [^\n]*\n\+\+\+ [^\n]*$/.test(normalized)) return { hunks: [], added: 0, removed: 0 };
  const start = normalized.startsWith("@@ ") ? 0 : headerEnd(lines);
  const hunks = start === undefined ? undefined : readHunks(lines, start);
  if (hunks === undefined || hunks.length === 0 || !validHunks(hunks)) return undefined;
  let added = 0,
    removed = 0;

  for (const { lines } of hunks) {
    for (const { kind } of lines) {
      if (kind === "added") added++;
      if (kind === "removed") removed++;
    }
  }

  return { hunks: hunks.map(({ lines }) => ({ lines })), added, removed };
}
