import type { BrowserOptions } from "./types.ts";

export type TestItem = { id: string; label: string };

export function items(texts = ["alpha", "beta", "alpha"]): TestItem[] {
  return texts.map((label, index) => ({ id: String(index), label }));
}

export function browserOptions(values = items()): BrowserOptions<TestItem> {
  return {
    initialSection: "saved",
    sections: [
      {
        id: "saved",
        label: "saved",
        load: async () => ({ items: values }),
        confirm: { label: "select", run: () => true },
        remove: {
          label: "remove",
          confirmation: "Delete again to remove (1.5s)",
          pending: "Removing item…",
          durationMs: 1500,
          enabled: () => true,
          run: async () => undefined
        }
      }
    ],
    key: (item) => item.id,
    search: async (visible, query) => visible.filter((item) => item.label.includes(query)),
    format: (visible) => ({
      items: visible.map((item) => ({ value: item.id, label: item.label.replace(/\s+/gu, " ") }))
    }),
    preview: (item) => ({ text: item.label })
  };
}
