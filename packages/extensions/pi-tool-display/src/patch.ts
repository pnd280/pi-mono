export type PatchLine = {
  kind: "added" | "removed" | "context";
  text: string;
  oldLine?: number;
  newLine?: number;
  noNewline?: true;
};

export type ParsedPatch = {
  hunks: { lines: PatchLine[] }[];
  added: number;
  removed: number;
};

const hunkHeader = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

function headerEnd(lines: readonly string[]): number | undefined {
  let files = 0;

  for (const [index, line] of lines.entries()) {
    if (line.startsWith("Binary files ") && line.endsWith("differ")) return undefined;
    if (line.startsWith("diff --git ") && ++files > 1) return undefined;
    if (line.startsWith("+++ "))
      return lines[index - 1]?.startsWith("--- ") ? index + 1 : undefined;
  }

  return undefined;
}

function hunkRange(startText: string | undefined, countText = "1", previousEnd: number) {
  const start = Number(startText),
    count = Number(countText);
  if (![start, count, start + count].every(Number.isSafeInteger)) return undefined;
  if (count !== 0 && start === 0) return undefined;
  const first = count === 0 ? start : start - 1;

  return first < previousEnd ? undefined : { start, count, end: first + count };
}

function readHunks(lines: readonly string[], start: number): ParsedPatch | undefined {
  const parsed: ParsedPatch = { hunks: [], added: 0, removed: 0 };
  let oldEnd = 0,
    newEnd = 0,
    index = start;

  while (index < lines.length) {
    const match = hunkHeader.exec(lines[index++] ?? "");
    const old = match && hunkRange(match[1], match[2], oldEnd);
    const next = match && hunkRange(match[3], match[4], newEnd);
    if (!old || !next) return undefined;
    const hunk: PatchLine[] = [];
    let oldLine = old.start,
      newLine = next.start,
      added = 0,
      removed = 0;

    for (; index < lines.length; index++) {
      const line = lines[index] ?? "";
      const text = line.slice(1);

      if (line.startsWith("\\")) {
        const previous = hunk.at(-1);
        if (!previous) return undefined;
        previous.noNewline = true;
      } else if (line.startsWith("+")) {
        hunk.push({ kind: "added", text, newLine: newLine++ });
        added++;
      } else if (line.startsWith("-")) {
        hunk.push({ kind: "removed", text, oldLine: oldLine++ });
        removed++;
      } else if (line === "" || line.startsWith(" "))
        hunk.push({ kind: "context", text, oldLine: oldLine++, newLine: newLine++ });
      else break;
    }

    if (!added && !removed) return undefined;
    if (oldLine - old.start !== old.count || newLine - next.start !== next.count) return undefined;
    parsed.hunks.push({ lines: hunk });
    parsed.added += added;
    parsed.removed += removed;
    oldEnd = old.end;
    newEnd = next.end;
  }

  return parsed.hunks.length ? parsed : undefined;
}

export function parsePatch(patch: string, maxBytes: number): ParsedPatch | undefined {
  if (Buffer.byteLength(patch) > maxBytes) return undefined;
  const normalized = patch.replaceAll("\r\n", "\n").replace(/\n+$/, "");
  const lines = normalized.split("\n");
  if (lines.some((line) => line.startsWith("\\") && line !== "\\ No newline at end of file"))
    return undefined;
  if (/^--- [^\n]*\n\+\+\+ [^\n]*$/.test(normalized)) return { hunks: [], added: 0, removed: 0 };
  const start = normalized.startsWith("@@ ") ? 0 : headerEnd(lines);

  return start === undefined ? undefined : readHunks(lines, start);
}
