import {
  sliceByColumn,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi
} from "@earendil-works/pi-tui";

import { compactDisplayText, sliceTerminalText } from "../terminal-text/index.ts";

export function wrapRows(text: string, width: number): string[] {
  if (width < 1 || text === "") return [];

  // Wrapping normally fits already. Avoid re-segmenting every styled row just to return it unchanged, including rows a compact preview will discard. Still clamp wide graphemes that cannot fit in a one-column viewport.
  return wrapTextWithAnsi(text, width).map((row) =>
    visibleWidth(row) > width ? truncateToWidth(row, width, "") : row
  );
}

/**
 * Puts styled items on rows of `width`, broken only between items, so no row ends with `separator`. An oversized item wraps, and a following item can share its final row.
 */
export function pack(items: readonly string[], separator: string, width: number): string[] {
  const rows: string[] = [];
  let row = "";

  for (const item of items) {
    if (item === "") continue;

    if (row && !item.includes("\n") && visibleWidth(row + separator + item) <= width) {
      row += separator + item;
      continue;
    }

    if (row) rows.push(row);
    const wrapped = wrapRows(item, width);
    row = wrapped.pop() ?? "";
    // A spread could exceed the argument limit for a long item in a narrow column.
    for (const line of wrapped) rows.push(line);
  }

  if (row) rows.push(row);

  return rows;
}

/** Wraps the first row at `firstWidth` and the remaining text at `restWidth`. */
export function wrapHangingRows(text: string, firstWidth: number, restWidth: number): string[] {
  const [first, ...wrapped] = wrapRows(text, firstWidth);
  if (first === undefined) return [];
  if (restWidth === firstWidth) return [first, ...wrapped];
  if (!wrapped.length || restWidth < 1) return [first];
  // Consume discarded break spaces or one source newline, keeping SGR state.
  const remainder = sliceByColumn(text, visibleWidth(first), Number.POSITIVE_INFINITY).replace(
    // oxlint-disable-next-line no-control-regex
    /^(?:\x1b\[[0-9;:]*m|[^\S\n])*(?:\n)?/,
    (gap) => gap.replace(/\s/g, "")
  );

  return [first, ...(remainder ? wrapRows(remainder, restWidth) : [""])];
}

/** One display line from at most `maxCharacters` of `text`, with `…` when clipped. */
export function displayLine(text: string, maxCharacters = 2048): string {
  const retained = sliceTerminalText(text, 0, maxCharacters).text;

  return compactDisplayText(retained) + (retained.length < text.length ? "…" : "");
}
