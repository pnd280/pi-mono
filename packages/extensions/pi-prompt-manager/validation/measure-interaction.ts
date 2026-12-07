import { randomUUID } from "node:crypto";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";

import { layoutPreview } from "@pi-mono/libs/tui/components/text-preview";

import { prepareItems, searchText } from "../src/search.ts";
import { readCollectionAsync, updateCollectionAsync } from "../src/storage/processing.ts";

const eventLoopDelay = monitorEventLoopDelay();

function rawCollection(count: number, text: (index: number) => string): Buffer {
  const entries = Array.from({ length: count }, (_, index) => ({
    id: randomUUID(),
    text: text(index),
    recordedAt: "2026-01-01T00:00:00Z"
  }));

  return Buffer.from(JSON.stringify({ version: 1, cwd: "/fixture", entries }));
}

async function measure(
  sample: string,
  run: () => Promise<[Record<string, number>, Record<string, number>?]>
): Promise<void> {
  eventLoopDelay.reset();
  eventLoopDelay.enable();
  while (eventLoopDelay.count === 0) await delay(1);

  try {
    const [metrics, trailing] = await run();
    await delay(20);
    console.log(
      JSON.stringify({ sample, ...metrics, maximumStallMs: eventLoopDelay.max / 1e6, ...trailing })
    );
  } finally {
    eventLoopDelay.disable();
  }
}

const samples = [
  { name: "large-record", count: 1, text: "word ".repeat(1_600_000) },
  { name: "large-collection", count: 8, text: "word ".repeat(1_600_000) },
  { name: "maximum-record-count", count: 5000, text: "small prompt for search and navigation" },
  { name: "newline-dense-record", count: 1, text: "\n".repeat(4_000_000) + "end" },
  {
    name: "large-record-multi-term-fuzzy",
    count: 1,
    text: "x".repeat(7_999_800) + "a-b-c d-e-f g-h-i j-k-l m-n-o p-q-r s-t-u v-w-z",
    query: "abc def ghi jkl mno pqr stu vwz"
  },
  {
    name: "overlapping-long-term",
    count: 1,
    text: "x" + "a".repeat(1_048_576),
    query: "a".repeat(65_536) + " b"
  }
];

for (const sample of samples) {
  const raw = rawCollection(sample.count, () => sample.text);
  await measure(sample.name, async () => {
    const start = performance.now();
    const collection = await readCollectionAsync({ collection: "drafts", cwd: "/fixture", raw });
    const loaded = performance.now();
    const items = await prepareItems(collection);
    const prepared = performance.now();
    await searchText(items, sample.query ?? "zzzz");
    const searched = performance.now();
    const first = items[0];
    if (!first) throw new Error(`Sample ${sample.name} produced no items.`);
    const lines = await layoutPreview(first.display, 40, () => true);
    const previewed = performance.now();

    return [
      {
        readMs: loaded - start,
        prepareMs: prepared - loaded,
        searchMs: searched - prepared,
        previewMs: previewed - searched
      },
      { previewLines: lines.length }
    ];
  });
}

for (const [count, size] of [
  [250, 33000],
  [5000, 1500]
] as const) {
  const raw = rawCollection(count, (index) => `${index}:` + "x".repeat(size));
  await measure(`history-${count}`, async () => {
    const start = performance.now();
    await updateCollectionAsync({
      collection: "history",
      cwd: "/fixture",
      raw,
      retention: count,
      operation: { kind: "add", text: "new incoming", recordedAt: "2026-01-02T00:00:00Z" }
    });

    return [{ updateMs: performance.now() - start }];
  });
}
