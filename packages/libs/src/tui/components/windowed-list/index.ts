import type { Theme } from "@earendil-works/pi-coding-agent";
import { SelectList, type SelectItem, type SelectListLayoutOptions } from "@earendil-works/pi-tui";

import { clipToWidth } from "../../text-budget/index.ts";

export type WindowedListOptions<Item> = {
  items: readonly Item[];
  selectedIndex: number;
  maxRows: number;
  width: number;
  theme: Pick<Theme, "fg">;
  chrome: "dim" | "muted";
  format(
    this: void,
    items: readonly Item[]
  ): { items: SelectItem[]; layout?: SelectListLayoutOptions };
};

export function renderWindowedList<Item>(options: WindowedListOptions<Item>): {
  lines: string[];
  start: number;
  count: number;
} {
  const { items, selectedIndex, maxRows, width, theme, chrome, format } = options;
  const count = Math.min(items.length, maxRows);
  if (!count || width < 1) return { lines: [], start: 0, count: 0 };
  const selected = Math.max(0, Math.min(items.length - 1, selectedIndex));
  const start = Math.max(0, Math.min(selected - Math.floor(count / 2), items.length - count));
  const formatted = format(items.slice(start, start + count));
  const listTheme = {
    selectedPrefix: (text: string) => theme.fg("accent", text),
    selectedText: (text: string) => theme.fg("accent", text),
    description: (text: string) => theme.fg("muted", text),
    scrollInfo: (text: string) => theme.fg(chrome, text),
    noMatch: (text: string) => theme.fg(chrome, text)
  };
  const list = new SelectList(formatted.items, count, listTheme, {
    truncatePrimary: ({ text, maxWidth }) => clipToWidth(text, maxWidth),
    ...formatted.layout
  });
  list.setSelectedIndex(selected - start);

  return {
    lines: list.render(width).map((line) => clipToWidth(line, width, "")),
    start,
    count
  };
}
