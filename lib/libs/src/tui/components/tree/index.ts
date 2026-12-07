import { truncateToWidth } from "@earendil-works/pi-tui";

import { TUI_GLYPHS } from "../../glyphs/index.ts";

export type TreeItem = {
  readonly rows: readonly string[];
};

type TreeStyleOptions = {
  width: number;
  indent?: number;
  style?: (text: string) => string;
};

type TreeOptions = TreeStyleOptions & {
  followingSibling?: boolean;
};

type TreeContinuationOptions = TreeStyleOptions & {
  hasChildren?: boolean;
};

function continuationPrefix(hasFollowingSibling: boolean): string {
  return hasFollowingSibling ? `${TUI_GLYPHS.tree.guide} ` : "  ";
}

export function renderTree(items: readonly TreeItem[], options: TreeOptions): string[] {
  const { width, indent = 0, style = (text) => text, followingSibling = false } = options;
  if (width < 1) return [];
  const prefix = " ".repeat(indent);
  const visible = items.filter((item) => item.rows.length > 0);

  return visible.flatMap((item, index) => {
    const more = index < visible.length - 1 || followingSibling;
    const continuation = prefix + continuationPrefix(more);

    const branch = more ? `${TUI_GLYPHS.tree.branch} ` : `${TUI_GLYPHS.tree.lastBranch} `;

    return item.rows.map((row, offset) =>
      truncateToWidth(style(offset === 0 ? prefix + branch : continuation) + row, width, "")
    );
  });
}

export function renderTreeContinuation(
  rows: readonly string[],
  options: TreeContinuationOptions
): string[] {
  const { width, indent = 0, style = (text) => text, hasChildren = false } = options;
  if (width < 1) return [];
  const prefix = style(" ".repeat(indent) + continuationPrefix(hasChildren));

  return rows.map((row) => truncateToWidth(prefix + row, width, ""));
}
