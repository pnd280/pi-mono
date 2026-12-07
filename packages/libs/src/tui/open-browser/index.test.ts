import { CURSOR_MARKER, getKeybindings, renderFakeCursor } from "@earendil-works/pi-tui";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import { inputHostFixture } from "../../validation/interactive-host/index.ts";
import { STEP_TIMEOUT_MS } from "../../validation/pi-process/index.ts";
import { browserOptions, items, type TestItem } from "../components/browser/test-fixture.ts";
import { openBrowser, type OpenBrowserOptions } from "./index.ts";

type Host = Awaited<ReturnType<typeof inputHostFixture>>;

const settle = (check: () => void) => vi.waitFor(check, { interval: 1, timeout: STEP_TIMEOUT_MS });

const shows = (host: Host, text: string) =>
  settle(() => expect(host.presentation?.render(80).join()).toContain(text));

function start(
  host: Host,
  browser: OpenBrowserOptions<TestItem>["browser"],
  overrides: Partial<OpenBrowserOptions<TestItem>> = {}
) {
  const abort = new AbortController();
  const opening = openBrowser({
    ui: host.ui,
    signal: abort.signal,
    browser,
    onError: vi.fn(),
    onInputRoutingUnavailable: vi.fn(),
    ...overrides
  });
  onTestFinished(async () => {
    abort.abort();
    await opening;
  });

  return { abort, opening };
}

it.each([24, 18])(
  "pages the shared browser through fullscreen terminal input at %i rows",
  async (rows) => {
    const host = await inputHostFixture();
    Object.defineProperty(host.terminal, "rows", { value: rows, configurable: true });
    host.ui.setEditorText("saved draft");
    const options = browserOptions(items(Array.from({ length: 40 }, (_, i) => `Item ${i}`)));
    const selected: string[] = [];

    options.sections[0]!.confirm!.run = (item) => {
      selected.push(item.id);

      return false;
    };

    const { abort, opening } = start(host, options);
    await shows(host, "Item 0");
    host.send("\r");
    expect(selected).toEqual(["0"]);
    host.render();
    host.transcript.scrollTo(40);
    host.render();
    host.send("\x1b[6~");
    host.send("\r");
    expect(selected[1]).toBeDefined();
    expect(selected[1]).not.toBe("0");
    expect(host.transcript.scrollTop).toBe(40);
    host.send("\x1b[5~");
    host.send("\r");
    expect(selected[2]).toBe("0");
    abort.abort();
    await opening;
    host.send("!");
    expect(host.ui.getEditorText()).toBe("saved draft!");
    host.send("\x1b[5~");
    expect(host.transcript.scrollTop).toBeLessThan(40);
  }
);

it.each([false, true])(
  "routes preview paging across real fullscreen remounts (inspection=%s)",
  async (inspection) => {
    const host = await inputHostFixture();
    const options = browserOptions(
      items([Array.from({ length: 100 }, (_, i) => `Detail ${i}`).join("\n")])
    );
    if (inspection)
      options.inspection = { index: 1, title: "Inspection", missingMessage: "Missing" };
    const unavailable = vi.fn();
    const afterClose = vi.fn();
    const { opening } = start(host, options, {
      onInputRoutingUnavailable: unavailable,
      afterClose
    });
    await shows(host, "Detail 0");
    if (!inspection) host.send("\x10");

    const firstVisibleDetail = () =>
      host.presentation
        ?.render(80)
        .join("\n")
        .match(/Detail \d+/)?.[0];

    for (const rows of [24, 18, 19, 10, 24]) {
      const previous = host.presentation;
      const oldOverlay = host.tui.hasOverlay();
      Object.defineProperty(host.terminal, "rows", { value: rows, configurable: true });
      previous?.render(80);
      if (oldOverlay !== rows < 19)
        await settle(() => expect(host.presentation).not.toBe(previous));
      await shows(host, "Detail 0");
      host.transcript.scrollTo(40);
      host.render();
      if (previous !== host.presentation) previous?.handleInput?.("\x1b[6~");
      expect(firstVisibleDetail()).toBe("Detail 0");
      host.send("\x1b[6~");
      const pagedDetail = firstVisibleDetail();
      expect(pagedDetail).toMatch(/^Detail [1-9]\d*$/);
      expect(host.transcript.scrollTop).toBe(40);
      host.send("\x1b[6;1:3~");
      expect(firstVisibleDetail()).toBe(pagedDetail);
      host.send("\x1b[5~");
      expect(firstVisibleDetail()).toBe("Detail 0");
      expect(afterClose).not.toHaveBeenCalled();
    }

    host.send("\x1b");
    if (!inspection) host.send("\x1b");
    await opening;
    expect(afterClose).toHaveBeenCalledOnce();
    expect(unavailable).not.toHaveBeenCalled();
  }
);

it("closes once when cancel is remapped to transcript paging and restores the editor before effects", async () => {
  const host = await inputHostFixture();
  getKeybindings().setUserBindings({ "tui.select.cancel": ["pageDown"] });
  host.ui.setEditorText("saved draft");
  const afterClose = vi.fn(() => {
    expect(host.ui.getEditorText()).toBe("saved draft");
    host.ui.setEditorText("after closure");
  });
  const { opening } = start(host, browserOptions(), { afterClose });
  await shows(host, "alpha");
  host.render();
  host.transcript.scrollTo(40);
  host.render();
  const stale = host.presentation!;
  host.send("\x1b[6~");
  await settle(() => expect(afterClose).toHaveBeenCalledOnce());
  await opening;
  expect(host.transcript.scrollTop).toBe(40);
  stale.handleInput?.("\x1b[6~");
  expect(afterClose).toHaveBeenCalledOnce();
  host.send("!");
  expect(host.ui.getEditorText()).toBe("after closure!");
  host.render();
  host.send("\x1b[6~");
  expect(host.transcript.scrollTop).toBeGreaterThan(40);
});

it("expires an inspection before its overlay mounts without popping an unrelated overlay", async () => {
  const host = await inputHostFixture("regular");
  const tui = host.tui;
  Object.defineProperty(tui.terminal, "rows", { value: 10 });
  const other = tui.showOverlay({ render: () => ["other overlay"], invalidate() {} });
  const entered = vi.fn();
  const mount = Promise.withResolvers<void>();
  onTestFinished(() => {
    other.hide();
  });
  const options = browserOptions();
  options.inspection = { index: 1, title: "Inspection", missingMessage: "Missing item" };
  const ui: OpenBrowserOptions<TestItem>["ui"] = {
    custom: (factory, settings) =>
      host.ui.custom(async (...args) => {
        const component = await factory(...args);

        if (settings?.overlay) {
          entered();
          await mount.promise;
        }

        return component;
      }, settings)
  };
  const afterClose = vi.fn();
  const { abort, opening } = start(host, options, { ui, afterClose });
  onTestFinished(() => mount.resolve());
  await settle(() => expect(entered).toHaveBeenCalledOnce());
  abort.abort();
  other.focus();
  expect(other.isFocused()).toBe(true);
  mount.resolve();
  await opening;
  expect(other.isFocused()).toBe(true);
  expect(afterClose).not.toHaveBeenCalled();
});

it("removes only after two distinct Delete presses on the same item before the deadline", async () => {
  const host = await inputHostFixture();
  const options = browserOptions();
  const removed: string[] = [];

  options.sections[0]!.remove!.run = async (item) => {
    removed.push(item.id);

    return undefined;
  };

  start(host, options);
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
  await shows(host, "beta");
  host.send("\x1b[3~");
  host.send("\x1b[3;1:2~");
  host.send("\x1b[B");
  host.send("\x1b[3~");
  const now = Date.now();
  vi.spyOn(Date, "now").mockReturnValue(now + 1500);
  host.send("\x1b[3~");
  expect(removed).toEqual([]);
  host.send("\x1b[3~");
  expect(removed).toEqual(["1"]);
});

it("keeps the previous result rows and footer hints while a query edit's search is pending", async () => {
  const host = await inputHostFixture();
  const defaults = browserOptions();
  const pending = Promise.withResolvers<TestItem[]>();
  onTestFinished(() => pending.resolve([]));
  const saved = defaults.sections[0]!;
  start(host, {
    ...defaults,
    sections: [
      { ...saved, alternate: { label: "open", run: () => true }, copy: async () => {} },
      { ...saved, id: "recent", label: "recent" }
    ],
    search: (visible, query, current) =>
      query === "b" ? pending.promise : defaults.search(visible, query, current)
  });
  const rows = () => host.presentation!.render(80);
  const outsideSearchBox = () => rows().filter((line) => !line.includes(CURSOR_MARKER));
  await shows(host, "beta");
  const before = outsideSearchBox();
  for (const hint of ["select", "open", "copy", "view"]) expect(before.join()).toContain(hint);
  host.send("b");
  expect(rows().join()).toContain("> b");
  expect(outsideSearchBox()).toEqual(before);
  pending.resolve(items().filter((item) => item.label === "beta"));
  await settle(() => expect(rows().join()).not.toContain("alpha"));
  expect(rows().join()).toContain("beta");
});

it("never renders pasted escape or control bytes in the search box", async () => {
  const host = await inputHostFixture();
  start(host, browserOptions());
  await shows(host, "beta");
  host.send(
    `\x1b[200~\x1b[31mred\x1b[0m \x1b]8;;https://example.com\x07link\x1b]8;;\x07 ${CURSOR_MARKER}\x9b2Jc1\x1b[201~`
  );
  const row = host.presentation!.render(80).find((line) => line.includes("red")) ?? "";
  expect(row.trimEnd()).toBe(`> red link 2Jc1${CURSOR_MARKER}${renderFakeCursor(" ")}`);
});
