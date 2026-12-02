import {
  sliceByColumn,
  stripTerminalSequences,
  truncateToWidth,
  visibleWidth
} from "@earendil-works/pi-tui";

const BORDER = "─";

export function labelBorder(
  border: string,
  label: string,
  color: (text: string) => string
): string {
  const text = ` ${label} ${BORDER}`;
  const width = visibleWidth(border);
  const start = width - visibleWidth(text);
  if (start < 1) return border;

  const covered = stripTerminalSequences(sliceByColumn(border, start - 1, width - start + 1));
  if (covered !== BORDER.repeat(width - start + 1)) return border;

  return truncateToWidth(border, start, "") + color(text);
}
