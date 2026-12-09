import { CURSOR_MARKER, renderFakeCursor } from "@earendil-works/pi-tui";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import { inputHostFixture } from "../../validation/interactive-host/index.ts";
import { STEP_TIMEOUT_MS } from "../../validation/pi-process/index.ts";
import { openBrowser } from "./index.ts";

type Host = Awaited<ReturnType<typeof inputHostFixture>>;

type Item = { id: string; label: string };

const settle = (check: () => void) => vi.waitFor(check, { interval: 1, timeout: STEP_TIMEOUT_MS });

const shows = (host: Host, text: string) =>
  settle(() => expect(host.presentation?.render(80).join()).toContain(text));

function start(host: Host, remove: (item: Item) => Promise<undefined> = async () => undefined) {
  const items = ["alpha", "beta"].map((label, index) => ({ id: String(index), label }));
  const abort = new AbortController();
  const opening = openBrowser<Item>({
    ui: host.ui,
    signal: abort.signal,
    browser: {
      initialSection: "saved",
      sections: [
        {
          id: "saved",
          label: "saved",
          load: async () => ({ items }),
          confirm: { label: "select", run: () => true },
          remove: {
            label: "remove",
            confirmation: "Delete again to remove (1.5s)",
            pending: "Removing item…",
            durationMs: 1500,
            enabled: () => true,
            run: remove
          }
        }
      ],
      key: (item) => item.id,
      search: async (visible, query) => visible.filter((item) => item.label.includes(query)),
      format: (visible) => ({
        items: visible.map((item) => ({ value: item.id, label: item.label }))
      }),
      preview: (item) => ({ text: item.label })
    },
    onError: vi.fn(),
    onInputRoutingUnavailable: vi.fn()
  });
  onTestFinished(async () => {
    abort.abort();
    await opening;
  });

  return { abort, opening };
}

it("removes only after two distinct Delete presses on the same item before the deadline", async () => {
  const host = await inputHostFixture();
  const removed: string[] = [];
  let now = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => now);
  onTestFinished(() => {
    vi.restoreAllMocks();
  });

  start(host, async (item) => {
    removed.push(item.id);

    return undefined;
  });
  await shows(host, "beta");
  host.send("\x1b[3~");
  host.send("\x1b[3;1:2~");
  host.send("\x1b[B");
  host.send("\x1b[3~");
  now += 1500;
  host.send("\x1b[3~");
  expect(removed).toEqual([]);
  host.send("\x1b[3~");
  expect(removed).toEqual(["1"]);
});

it("never renders pasted escape or control bytes in the search box, and returns the editor draft", async () => {
  const host = await inputHostFixture();
  host.ui.setEditorText("draft\nline");
  const { abort, opening } = start(host);
  await shows(host, "beta");
  host.send(
    `\x1b[200~\x1b[31mred\x1b[0m \x1b]8;;https://example.com\x07link\x1b]8;;\x07 ${CURSOR_MARKER}\x9b2Jc1\x1b[201~`
  );
  const row = host.presentation!.render(80).find((line) => line.includes("red")) ?? "";
  expect(row.trimEnd()).toBe(`> red link 2Jc1${CURSOR_MARKER}${renderFakeCursor(" ")}`);

  abort.abort();
  await opening;
  expect(host.ui.getEditorText()).toBe("draft\nline");
  host.send("x");
  await settle(() => expect(host.ui.getEditorText()).toBe("draft\nlinex"));
});
