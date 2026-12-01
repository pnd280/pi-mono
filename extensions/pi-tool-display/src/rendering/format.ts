import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import type { CodeHighlightOptions } from "@pi-mono/libs/tui/components/code-highlight";
import { renderTree, type TreeItem } from "@pi-mono/libs/tui/components/tree";
import { displayText, sliceTerminalText } from "@pi-mono/libs/tui/terminal-text";
import { wrapRows } from "@pi-mono/libs/tui/text-budget";

import type { Projection, DisplayTheme } from "./types.ts";

const MAX_HIGHLIGHT_BYTES = 512 * 1024;

export const COMPACT_OUTPUT_CHARACTERS = 16 * 1024;

/** The omission notice's shortcut suffix, from the renderer's keybinding labels; empty when expansion has no key. */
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

export function styleParameters(text: string, theme: DisplayTheme): string {
  if (Buffer.byteLength(text) > MAX_HIGHLIGHT_BYTES) return theme.fg("text", text);

  // Tokenise our serialised JSON, not arbitrary output. Quoted values may contain punctuation and escaped quotes that must not be mistaken for structure.
  return text.replace(
    /"(?:\\.|[^"\\])*"(\s*:)?|[{}[\],:()]|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|true|false|null/g,
    (token: string, colon: string | undefined) =>
      theme.fg(colon || "{}[],:()".includes(token) ? "dim" : "text", token)
  );
}

type RowBudgetOptions = {
  width: number;
  maxRows: number;
  notice: (omittedRows: number) => string;
};

/** The notice occupies one budgeted row; retain both initial and final diagnostics. */
function compactRows(rows: readonly string[], options: RowBudgetOptions): string[] {
  const { maxRows, width, notice } = options;
  if (maxRows < 1 || width < 1) return [];
  if (rows.length <= maxRows) return [...rows];
  const retained = maxRows - 1;
  const head = Math.ceil(retained / 2);
  const tail = Math.floor(retained / 2);
  const omitted = rows.length - retained;

  return [
    ...rows.slice(0, head),
    truncateToWidth(notice(omitted), width, "…"),
    ...(tail > 0 ? rows.slice(-tail) : [])
  ];
}

type TextBudgetOptions = {
  width: number;
  maxRows: number;
  /** Maximum UTF-16 code units formatted, divided between the head and tail. */
  maxCharacters: number;
  /** Undefined means the source was excerpted without measuring its full wrapped height. */
  notice: (omittedRows: number | undefined) => string;
};

/** Bound formatting, not retained output. Excerpts keep whole graphemes and escapes. */
function compactText(text: string, options: TextBudgetOptions): string[] {
  const { maxRows, width, maxCharacters, notice } = options;
  if (maxRows < 1 || width < 1) return [];
  if (text.length <= maxCharacters) return compactRows(wrapRows(text, width), options);
  const omission = truncateToWidth(notice(undefined), width, "…");
  if (maxRows === 1) return [omission];
  const head = Math.ceil((maxRows - 1) / 2),
    tail = Math.floor((maxRows - 1) / 2);
  const prefix = sliceTerminalText(text, 0, Math.ceil(maxCharacters / 2)).text;
  const suffix = tail
    ? sliceTerminalText(text, text.length - Math.floor(maxCharacters / 2), text.length, {
        preserveSgr: true
      })
    : undefined;

  return [
    ...wrapRows(prefix, width).slice(0, head),
    omission,
    ...(suffix ? wrapRows(suffix.leadingSgr + suffix.text, width).slice(-tail) : [])
  ];
}

export function output(text: string, p: Projection, maximum = 5, expanded = p.expanded): string[] {
  const width = bodyWidth(p.width);

  return expanded || maximum === Number.MAX_SAFE_INTEGER
    ? wrapRows(text, width)
    : compactText(text, {
        maxRows: maximum,
        width,
        maxCharacters: COMPACT_OUTPUT_CHARACTERS,
        notice: (omitted) =>
          p.theme.fg(
            "dim",
            omitted === undefined
              ? `… more output${expansionHint(p)}`
              : `… ${omitted} more rows${expansionHint(p)}`
          )
      });
}

export function message(text: string, p: Projection, color: Parameters<Theme["fg"]>[0]): string[] {
  return wrapRows(p.theme.fg(color, displayText(text)), bodyWidth(p.width));
}

export function reference(label: string, value: string, p: Projection): string {
  return p.theme.fg("dim", label) + p.theme.fg("text", displayText(value));
}
