import {
  sliceByColumn,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi
} from "@earendil-works/pi-tui";

import { compactDisplayText, sliceTerminalText } from "../terminal-text/index.ts";

// oxlint-disable-next-line no-control-regex -- The pattern must match terminal control bytes.
const printableAsciiTabBellEscape = /^[\t\x07\x1b\x20-\x7e]*$/;

const maxClipShortcutUnitsPerColumn = 8;

export function clipToWidth(text: string, width: number, ellipsis = "..."): string {
  return width > 0 &&
    text.length <= width * maxClipShortcutUnitsPerColumn &&
    printableAsciiTabBellEscape.test(text) &&
    visibleWidth(text) <= width
    ? text
    : truncateToWidth(text, width, ellipsis);
}

export function wrapRows(text: string, width: number): string[] {
  if (width < 1 || text === "") return [];

  return wrapTextWithAnsi(text, width).map((row) =>
    visibleWidth(row) > width ? truncateToWidth(row, width, "") : row
  );
}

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
    for (const line of wrapped) rows.push(line);
  }

  if (row) rows.push(row);

  return rows;
}

export function wrapHangingRows(text: string, firstWidth: number, restWidth: number): string[] {
  const [first, ...wrapped] = wrapRows(text, firstWidth);
  if (first === undefined) return [];
  if (restWidth === firstWidth) return [first, ...wrapped];
  if (!wrapped.length || restWidth < 1) return [first];
  const remainder = sliceByColumn(text, visibleWidth(first), Number.POSITIVE_INFINITY).replace(
    // oxlint-disable-next-line no-control-regex
    /^(?:\x1b\[[0-9;:]*m|[^\S\n])*(?:\n)?/,
    (gap) => gap.replace(/\s/g, "")
  );

  return [first, ...(remainder ? wrapRows(remainder, restWidth) : [""])];
}

const maxDisplayLineCharacters = 2048;

export function displayLine(text: string): string {
  const retained = sliceTerminalText(text, 0, maxDisplayLineCharacters).text;

  return compactDisplayText(retained) + (retained.length < text.length ? "…" : "");
}
