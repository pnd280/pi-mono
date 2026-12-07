import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import type { CodeHighlightOptions } from "@pi-mono/libs/tui/components/code-highlight";
import {
  renderTree,
  renderTreeContinuation,
  type TreeItem
} from "@pi-mono/libs/tui/components/tree";
import { displayText, sliceTerminalText } from "@pi-mono/libs/tui/terminal-text";
import { wrapRows } from "@pi-mono/libs/tui/text-budget";

import type { Projection, DisplayTheme } from "./types.ts";

const MAX_HIGHLIGHT_BYTES = 512 * 1024;

export const COMPACT_OUTPUT_CHARACTERS = 16 * 1024;

export function expansionHint(p: Pick<Projection, "context">): string {
  const key = p.context.keyText("app.tools.expand");

  return key ? ` (${key} to expand)` : "";
}

export const codeHighlightLimits = {
  maxBytes: MAX_HIGHLIGHT_BYTES,
  maxLines: 10_000,
  maxLineBytes: 4096
} satisfies CodeHighlightOptions;

export function bodyWidth(width: number): number {
  return Math.max(1, width - 4);
}

export function tree(
  items: readonly TreeItem[],
  p: Projection,
  followingSibling = false
): string[] {
  return renderTree(items, {
    width: p.width,
    indent: 2,
    style: (text) => p.theme.fg("dim", text),
    followingSibling
  });
}

export function continuation(
  rows: readonly string[],
  p: { width: number; theme: Pick<DisplayTheme, "fg"> },
  hasChildren: boolean
): string[] {
  return renderTreeContinuation(rows, {
    width: p.width,
    indent: 2,
    style: (text) => p.theme.fg("dim", text),
    hasChildren
  });
}

export function styleParameters(text: string, theme: DisplayTheme): string {
  if (Buffer.byteLength(text) > MAX_HIGHLIGHT_BYTES) return theme.fg("text", text);

  return text.replace(
    /"(?:\\.|[^"\\])*"(\s*:)?|[{}[\],:()]|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|true|false|null/g,
    (token: string, colon: string | undefined) =>
      theme.fg(colon || "{}[],:()".includes(token) ? "dim" : "text", token)
  );
}

export function wrap(text: string, p: { width: number }): string[] {
  return wrapRows(text, bodyWidth(p.width));
}

export function omission(detail: string, p: Projection): string {
  return truncateToWidth(
    p.theme.fg("dim", `… ${detail}${expansionHint(p)}`),
    bodyWidth(p.width),
    "…"
  );
}

function elide(
  head: readonly string[],
  detail: string,
  tail: readonly string[],
  p: Projection,
  maximum: number
): string[] {
  return [
    ...head.slice(0, Math.ceil((maximum - 1) / 2)),
    omission(detail, p),
    ...tail.slice(-Math.floor((maximum - 1) / 2))
  ];
}

export function output(text: string, p: Projection, maximum = 5): string[] {
  if (p.expanded) return wrap(text, p);

  if (text.length > COMPACT_OUTPUT_CHARACTERS) {
    const head = sliceTerminalText(text, 0, Math.ceil(COMPACT_OUTPUT_CHARACTERS / 2)).text;
    const tail = sliceTerminalText(
      text,
      text.length - Math.floor(COMPACT_OUTPUT_CHARACTERS / 2),
      text.length,
      { preserveSgr: true }
    );

    return elide(wrap(head, p), "more output", wrap(tail.leadingSgr + tail.text, p), p, maximum);
  }

  const rows = wrap(text, p);
  if (rows.length <= maximum) return rows;

  return elide(rows, `${rows.length - (maximum - 1)} more rows`, rows, p, maximum);
}

export function message(text: string, p: Projection, color: Parameters<Theme["fg"]>[0]): string[] {
  return wrap(p.theme.fg(color, displayText(text)), p);
}

export function reference(label: string, value: string, p: Projection): string {
  return p.theme.fg("dim", label) + p.theme.fg("text", displayText(value));
}
