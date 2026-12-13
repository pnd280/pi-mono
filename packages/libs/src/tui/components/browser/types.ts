import type { Theme } from "@earendil-works/pi-coding-agent";

import type { WindowedListOptions } from "../windowed-list/index.ts";

export type BrowserSnapshot<Item> = {
  items: Item[];
  message?: string;
};

type BrowserSelectionAction<Item> = {
  label: string;
  run(item: Item): boolean | Promise<boolean>;
};

type BrowserAlternateAction<Item> = BrowserSelectionAction<Item> & {
  hinted?(item: Item): boolean;
};

type BrowserRemoval<Item> = {
  label: string;
  confirmation: string;
  pending: string;
  durationMs: number;
  enabled(item: Item): boolean;
  run(item: Item, signal: AbortSignal): Promise<BrowserSnapshot<Item> | undefined>;
};

export type BrowserSection<Item> = {
  id: string;
  label: string;
  initialQuery?: string;
  load(signal: AbortSignal): Promise<BrowserSnapshot<Item>>;
  confirm?: BrowserSelectionAction<Item>;
  alternate?: BrowserAlternateAction<Item>;
  copy?(item: Item): Promise<void>;
  remove?: BrowserRemoval<Item>;
};

type BrowserPreview<Item> =
  | {
      preview(item: Item): { text: string; metadata?: string };
      inspection?: { index: number; title: string; missingMessage: string };
    }
  | { preview?: undefined; inspection?: undefined };

export type BrowserOptions<Item> = BrowserPreview<Item> & {
  sections: readonly BrowserSection<Item>[];
  initialSection: string;
  key(item: Item): string;
  search(items: Item[], query: string, current: () => boolean): Promise<Item[]>;
  format(
    items: readonly Item[],
    theme: Pick<Theme, "fg" | "bold">
  ): ReturnType<WindowedListOptions<Item>["format"]>;
  details?(item: Item): string;
};
