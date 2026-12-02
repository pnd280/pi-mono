import { setImmediate } from "node:timers/promises";

import { DynamicBorder } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

const SCAN_SIZE = 4096;

export async function layoutPreview(
  text: string,
  width: number,
  current: () => boolean
): Promise<string[]> {
  const lines: string[] = [];
  const wrapWidth = Math.max(1, width);
  let prefix = "";
  let start = 0;
  let offset = 0;
  let steps = 0;

  do {
    if (steps++ % 32 === 0) {
      await setImmediate();
      if (!current()) return [];
    }

    const scanEnd = Math.min(text.length, offset + SCAN_SIZE);
    const chunk = text.slice(offset, scanEnd);
    const newline = Math.max(chunk.lastIndexOf("\n"), chunk.lastIndexOf("\r"));
    let end = newline < 0 ? -1 : offset + newline + 1;
    if (scanEnd === text.length) end = scanEnd;
    if (text[end - 1] === "\r" && text[end] === "\n") end++;
    offset = Math.max(scanEnd, end);
    if (end < 0) continue;

    const wrapped = wrapTextWithAnsi(prefix + text.slice(start, end), wrapWidth);
    if (end < text.length) prefix = wrapped.pop() ?? "";
    for (const line of wrapped) lines.push(line);
    start = end;
  } while (offset < text.length);

  return lines;
}

type PreviewLayout = { width: number; lines: string[] | undefined };

export class ScrollableTextPreview {
  private text = "";
  private height = 1;
  private offset = 0;
  private disposed = false;
  private layout: PreviewLayout | undefined;

  constructor(private readonly options: { changed(): void; current(): boolean }) {}

  setText(text: string): void {
    if (text === this.text) return;
    this.text = text;
    this.layout = undefined;
    this.offset = 0;
  }

  setViewport({ height, scroll }: { height: number; scroll: number }): void {
    this.height = height;
    this.offset = scroll;
  }

  get loading(): boolean {
    return this.layout?.lines === undefined;
  }

  get scroll(): number {
    return this.offset;
  }

  get overflow(): { above: number; below: number } {
    const lines = this.layout?.lines;

    return lines === undefined
      ? { above: 0, below: 0 }
      : { above: this.offset, below: Math.max(0, lines.length - this.offset - this.height) };
  }

  render(width: number): string[] {
    if (this.layout?.width !== width) this.prepare(width);
    const lines = this.layout?.lines;
    if (lines === undefined) return [];
    this.offset = Math.min(this.offset, Math.max(0, lines.length - this.height));

    return lines
      .slice(this.offset, this.offset + this.height)
      .map((line) => truncateToWidth(line, width));
  }

  private prepare(width: number): void {
    const layout: PreviewLayout = { width, lines: undefined };
    this.layout = layout;
    const current = () => !this.disposed && this.options.current() && this.layout === layout;
    void layoutPreview(this.text, width, current).then((lines) => {
      if (!current()) return;
      layout.lines = lines;
      this.options.changed();
    });
  }

  dispose(): void {
    this.disposed = true;
    this.layout = undefined;
  }
}

export function renderOverflowBorder(
  width: number,
  {
    direction,
    hidden,
    prefix = "",
    color
  }: {
    direction: "↑" | "↓";
    hidden: number;
    prefix?: string;
    color(this: void, text: string): string;
  }
): string {
  width = Math.max(0, Math.floor(width));
  if (!width) return "";
  const border = new DynamicBorder((text: string) => color(text));
  const label = hidden > 0 ? ` ${direction} ${hidden} more ` : "";
  const labelWidth = visibleWidth(label);
  if (labelWidth + 2 > width) return truncateToWidth(color(label), width);
  const heading = truncateToWidth(prefix, Math.max(0, width - labelWidth - 2));
  const headingWidth = visibleWidth(heading);
  if (!label) return heading + border.render(width - headingWidth)[0];
  const leftWidth = Math.max(headingWidth + 1, Math.floor((width - labelWidth) / 2));

  return (
    heading +
    border.render(leftWidth - headingWidth)[0] +
    color(label) +
    border.render(width - leftWidth - labelWidth)[0]
  );
}
