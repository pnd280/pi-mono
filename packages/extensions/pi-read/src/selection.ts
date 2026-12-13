import { z } from "zod";

const coordinate = z.int().min(1);

export const selectionInputSchema = z.strictObject({
  startLine: coordinate.describe("First selected file line, starting at 1"),
  startColumn: coordinate
    .optional()
    .describe("First selected Unicode code point, starting at 1; defaults to 1"),
  endLine: coordinate.optional().describe("Last selected file line; defaults to startLine"),
  endColumn: coordinate
    .optional()
    .describe("Exclusive Unicode code point column on endLine; omit to select through the line end")
});

export const selectionSchema = selectionInputSchema
  .transform((input) => ({
    ...input,
    startColumn: input.startColumn ?? 1,
    endLine: input.endLine ?? input.startLine
  }))
  .refine(
    (span) =>
      span.endLine > span.startLine ||
      (span.endLine === span.startLine &&
        (span.endColumn === undefined || span.endColumn > span.startColumn))
  );

export type Selection = z.output<typeof selectionSchema>;

type SelectedSource = {
  lines: string[];
  ranges: { line: number; start: number; end: number }[];
  partial: boolean;
};

export function selectSource(
  lines: readonly string[],
  firstLine: number,
  span: Selection
): SelectedSource {
  const selected: string[] = [];
  const ranges: SelectedSource["ranges"] = [];
  const from = Math.max(0, span.startLine - firstLine);
  const to = Math.min(lines.length - 1, span.endLine - firstLine);

  for (let index = from; index <= to; index++) {
    const line = lines[index];
    if (line === undefined) continue;
    const points = Array.from(line);
    const number = firstLine + index;
    const start = number === span.startLine ? span.startColumn - 1 : 0;
    const end =
      number === span.endLine && span.endColumn !== undefined ? span.endColumn - 1 : points.length;
    const rangeStart = points.slice(0, start).join("").length;
    const text = points.slice(start, end).join("");
    selected.push(text);
    ranges.push({ line: index, start: rangeStart, end: rangeStart + text.length });
  }

  return {
    lines: selected,
    ranges,
    partial: span.startLine < firstLine || span.endLine >= firstLine + lines.length
  };
}

export function selectionLabel(span: Selection): string {
  const start =
    span.startColumn === 1 ? `${span.startLine}` : `${span.startLine}:${span.startColumn}`;
  if (span.endLine === span.startLine && span.endColumn === undefined) return start;
  const end =
    span.endColumn === undefined ? `${span.endLine}` : `${span.endLine}:${span.endColumn}`;

  return `${start}-${end}`;
}

export function selectionPreview(source: SelectedSource): string {
  if (!source.lines.some((line) => line.length > 0))
    return source.partial
      ? "The selection contains no text in this read window. Check selection coordinates, offset, and limit."
      : "The selection contains no text: its lines are empty or its columns are past the line end.";
  let truncated = source.lines.length > 5;
  const excerpt = truncated
    ? [...source.lines.slice(0, 2), "…", ...source.lines.slice(-2)]
    : source.lines;
  const bounded = excerpt.map((line) => {
    const points = Array.from(line);
    if (points.length <= 500) return line;
    truncated = true;

    return points.slice(0, 250).join("") + "…" + points.slice(-249).join("");
  });
  const qualifiers = [source.partial ? "partial" : "", truncated ? "truncated" : ""]
    .filter(Boolean)
    .join(", ");

  return `Selected source preview${qualifiers && ` (${qualifiers})`}:\n${bounded.join("\n")}`;
}
