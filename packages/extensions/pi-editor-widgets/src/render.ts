import { stripTerminalSequences, visibleWidth, type Component } from "@earendil-works/pi-tui";
import { clipToWidth } from "@pi-mono/libs/tui/text-budget";

type Cell = {
  component: Component;
  x: number;
  y: number;
  width: number;
  height: number;
  renderWidth: number;
  images: boolean;
};

export type Rendered = { lines: readonly string[]; cells: Cell[] };

type Align = "top" | "bottom";

type Item = {
  component: Component;
  lines: readonly string[];
  width: number;
  group: number;
  bullet: boolean;
  images: boolean;
};

const content = (line: string) => stripTerminalSequences(line).trim().length > 0;

const painted = (line: string) =>
  content(line) ||
  line
    // oxlint-disable-next-line no-control-regex -- Only resets and known non-painting SGR codes are neutral.
    .replace(/\x1b\[(?:0|1|2|3|22|23|3[0-7]|39|9[0-7]|38;5;\d+|38;2;\d+;\d+;\d+)?m/gu, "")
    .includes("\x1b");

function compactWidth(line: string): number {
  if (!line.endsWith(" ")) return visibleWidth(line);
  // oxlint-disable-next-line no-control-regex -- Inspect ESC without changing terminal output.
  if (line.replace(/\x1b\[[\d;]*m/gu, "").includes("\x1b")) return visibleWidth(line);
  const trimmed = line.replace(/ +$/u, "");
  const reset = trimmed.lastIndexOf("\x1b[0m");
  const active = trimmed.slice(reset < 0 ? 0 : reset + 4);
  const neutral = active.replace(
    // oxlint-disable-next-line no-control-regex -- Only known non-painting SGR codes are neutral.
    /\x1b\[(?:1|2|3|22|23|3[0-7]|39|9[0-7]|38;5;\d+|38;2;\d+;\d+;\d+)m/gu,
    ""
  );

  return visibleWidth(neutral.includes("\x1b") ? line : trimmed);
}

type Output = { component: Component; lines: readonly string[] };

function measure(row: string[], outputs: ReadonlyMap<string, Output>, width: number): Item[] {
  const items: Item[] = [];
  let group = 0;
  let bullet = false;

  for (const id of row) {
    if (id === "separator") {
      bullet = true;
      continue;
    }

    if (id === "flex") {
      group++;
      bullet = false;
      continue;
    }

    const source = outputs.get(id);
    if (!source) continue;
    const output = source.lines;
    const images = output.some(
      (line) => line.includes("\x1b_G") || line.includes("\x1b]1337;File=")
    );
    const lines = images ? output : output.map((line) => clipToWidth(line, width));
    if (!images && !lines.some(painted)) continue;
    items.push({
      component: source.component,
      lines,
      width: images ? width : lines.reduce((max, line) => Math.max(max, compactWidth(line)), 1),
      group,
      bullet,
      images
    });
    bullet = false;
  }

  const singleton = items.length === 1 ? items[0] : undefined;
  if (singleton && !row.includes("flex")) singleton.width = width;

  return items;
}

function gap(left: Item | undefined, right: Item): number {
  if (!left) return 0;

  return left.group === right.group && right.bullet ? 3 : 1;
}

function wrap(items: Item[], width: number): Item[][] {
  const rows: Item[][] = [];
  let used = 0;

  for (const item of items) {
    const current = rows.at(-1);
    const next = current ? used + gap(current.at(-1), item) + item.width : Infinity;

    if (current && next <= width) {
      current.push(item);
      used = next;
    } else {
      rows.push([item]);
      used = item.width;
    }
  }

  return rows;
}

function compose(
  items: Item[],
  {
    width,
    hasFlex,
    separator,
    align
  }: { width: number; hasFlex: boolean; separator: string; align: Align }
): Rendered {
  const height = Math.max(0, ...items.map((item) => item.lines.length));
  const top = (item: Item) => (align === "bottom" ? height - item.lines.length : 0);
  const lineAt = (item: Item, y: number) => item.lines[y - top(item)] ?? "";
  const needed = items.reduce(
    (sum, item, index) => sum + item.width + gap(items[index - 1], item),
    0
  );
  const spare = hasFlex ? Math.max(0, width - needed) : 0;
  let x = items[0]?.group === 1 ? spare : 0;
  const placed = items.map((item, index) => {
    const previous = items[index - 1];
    if (previous && previous.group !== item.group) x += spare;
    x += gap(previous, item);
    const cell: Cell = {
      component: item.component,
      x,
      y: top(item),
      width: item.width,
      height: item.lines.length,
      renderWidth: width,
      images: item.images
    };
    x += item.width;

    return { item, cell };
  });
  const cells = placed.map(({ cell }) => cell);
  if (items[0]?.images) return { lines: items[0].lines, cells };
  const lines = Array.from({ length: height }, (_, y) => {
    let line = "";

    placed.forEach(({ item, cell }, index) => {
      const previous = items[index - 1];
      const current = clipToWidth(lineAt(item, y), item.width, "");
      const bullet =
        previous &&
        previous.group === item.group &&
        item.bullet &&
        content(lineAt(previous, y)) &&
        content(current);
      const padding = Math.max(0, cell.x - visibleWidth(line));
      line += bullet ? " ".repeat(Math.max(0, padding - 3)) + separator : " ".repeat(padding);
      line += current + "\x1b[0m\x1b]8;;\x07";
    });

    return clipToWidth(line, width);
  });

  return { lines, cells };
}

type RowOptions = {
  sources: ReadonlyMap<string, Component>;
  width: number;
  separator: string;
  align?: Align;
};

function sameLines(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;

  return true;
}

type RowOutputs = ReadonlyMap<string, Output>;

function sameOutputs(a: readonly RowOutputs[], b: readonly RowOutputs[]): boolean {
  if (a.length !== b.length) return false;

  for (let row = 0; row < a.length; row++) {
    const current = a[row];
    const previous = b[row];
    if (!current || !previous || current.size !== previous.size) return false;
    const previousEntries = previous.entries();

    for (const [id, output] of current) {
      const next = previousEntries.next();
      if (next.done) return false;
      const [otherId, other] = next.value;
      if (
        id !== otherId ||
        other.component !== output.component ||
        !sameLines(other.lines, output.lines)
      )
        return false;
    }
  }

  return true;
}

export class RegionRenderer {
  private last:
    | {
        rows: string[][];
        width: number;
        separator: string;
        align: Align;
        outputs: readonly RowOutputs[];
        rendered: Rendered;
      }
    | undefined;

  render(rows: string[][], { sources, width, separator, align = "top" }: RowOptions): Rendered {
    const outputs = rows.map((row) => {
      const rowOutputs = new Map<string, Output>();

      for (const id of row) {
        const component = sources.get(id);
        if (component) rowOutputs.set(id, { component, lines: component.render(width) });
      }

      return rowOutputs;
    });

    const last = this.last;
    if (
      last?.rows === rows &&
      last.width === width &&
      last.separator === separator &&
      last.align === align &&
      sameOutputs(outputs, last.outputs)
    )
      return last.rendered;
    const rendered = renderRows(rows, outputs, { width, separator, align });
    const snapshot = outputs.map(
      (rowOutputs) =>
        new Map(
          [...rowOutputs].map(
            ([id, output]) => [id, { ...output, lines: [...output.lines] }] as const
          )
        )
    );
    this.last = { rows, width, separator, align, outputs: snapshot, rendered };

    return rendered;
  }

  reset(): void {
    this.last = undefined;
  }
}

function renderRows(
  rows: string[][],
  outputs: readonly RowOutputs[],
  { width, separator, align }: { width: number; separator: string; align: Align }
): Rendered {
  const lines: string[] = [];
  const cells: Cell[] = [];

  for (const [index, row] of rows.entries()) {
    for (const items of wrap(measure(row, outputs[index] ?? new Map(), width), width)) {
      const rendered = compose(items, {
        width,
        hasFlex: row.includes("flex"),
        separator,
        align
      });
      const offset = lines.length;
      cells.push(...rendered.cells.map((cell) => ({ ...cell, y: cell.y + offset })));
      lines.push(...rendered.lines);
    }
  }

  return { lines, cells };
}

export function clip(rendered: Rendered, height: number, width: number): Rendered {
  if (rendered.lines.length <= height) return rendered;
  let visible = Math.max(0, height - 1);
  const splitImage = rendered.cells.find(
    (cell) => cell.images && cell.y < visible && cell.y + cell.height > visible
  );
  if (splitImage) visible = splitImage.y;

  return {
    lines:
      height > 0
        ? [...rendered.lines.slice(0, visible), clipToWidth("… widgets clipped", width)]
        : [],
    cells: rendered.cells
      .filter((cell) => cell.y < visible)
      .map((cell) => ({ ...cell, height: Math.min(cell.height, visible - cell.y) }))
  };
}
