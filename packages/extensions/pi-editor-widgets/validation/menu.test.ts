import { mkdirSync, readFileSync, rmdirSync } from "node:fs";

import { getKeybindings } from "@earendil-works/pi-tui";
import type { hostFixture } from "@pi-mono/libs/validation/interactive-host";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import { defaultLayout } from "../src/layout.ts";
import { WidgetMenu } from "../src/menu/widget-menu.ts";
import { widgetSettings } from "../src/settings.ts";
import { coordinatorFor, plain, select, widgetHost } from "./fixture.ts";

const enter = "\r";
const down = "\x1b[B";
const remove = "\x1b[3~";
const save = "\x13";
const footerStatusRow = [down, down, enter, down, down, enter];
const hiddenByDefault = ["builtin:git-changes", "builtin:no-session"];

function menuFor(fixture: Awaited<ReturnType<typeof hostFixture>>) {
  const settings = widgetSettings({
    cwd: fixture.directory,
    agentDir: fixture.agentDir,
    projectTrusted: true
  });
  const coordinator = coordinatorFor(fixture);
  const preferences = settings.load();
  coordinator.apply(preferences.project ?? preferences.global);
  const menu = new WidgetMenu({
    settings,
    preferences,
    coordinator,
    theme: () => fixture.ui.theme,
    keys: getKeybindings(),
    rows: () => fixture.terminal.rows,
    requestRender: vi.fn(),
    close: vi.fn()
  });

  onTestFinished(() => menu.dispose());

  return { settings, coordinator, menu };
}

it("retains a draft after a failed save and applies it once a retry succeeds", async () => {
  const fixture = await widgetHost();
  fixture.ui.setWidget("one", ["NATIVE"]);
  widgetSettings({
    cwd: fixture.directory,
    agentDir: fixture.agentDir,
    projectTrusted: true
  }).save("global", defaultLayout());
  const { settings, coordinator, menu } = menuFor(fixture);
  const before = readFileSync(settings.paths.global, "utf8");
  menu.handleInput(enter);
  menu.handleInput(enter);
  menu.handleInput(remove);
  mkdirSync(`${settings.paths.global}.lock`);
  menu.handleInput(save);
  expect(readFileSync(settings.paths.global, "utf8")).toBe(before);
  expect(plain(fixture.host.widgetContainerAbove.render(80))).not.toContain("NATIVE");
  coordinator.showDraft(undefined);
  expect(plain(fixture.host.widgetContainerAbove.render(80))).toContain("NATIVE");
  rmdirSync(`${settings.paths.global}.lock`);
  menu.handleInput(save);
  expect(settings.load().global?.hidden).toEqual([...hiddenByDefault, "widget:one"]);
  expect(settings.load().global?.aboveEditor.flat()).not.toContain("widget:one");
  expect(plain(fixture.host.widgetContainerAbove.render(80))).not.toContain("NATIVE");
});

it("refuses a stale menu save after footer ownership is lost", async () => {
  const fixture = await widgetHost();
  const { settings, menu } = menuFor(fixture);
  for (let index = 0; index < 3; index++) menu.handleInput(down);
  menu.handleInput(enter);
  fixture.ui.setFooter(() => ({ render: () => ["OTHER"], invalidate() {} }));
  menu.handleInput(save);
  expect(() => readFileSync(settings.paths.global)).toThrow();
  expect(plain(fixture.host.footerContainer.render(80))).toContain("OTHER");
});

it.each(["global", "inherited project"])(
  "keeps the selected status identity in %s when new statuses sort ahead of it",
  async (scope) => {
    const fixture = await widgetHost();
    fixture.ui.setStatus("middle", "MIDDLE");
    fixture.ui.setStatus("last", "LAST");
    const { menu, settings } = menuFor(fixture);
    if (scope === "inherited project") menu.handleInput("\t");
    for (const key of footerStatusRow) menu.handleInput(key);
    select(menu, "middle");
    menu.render(80);
    if (scope === "inherited project") menu.handleInput("\t");
    fixture.ui.setStatus("first", "FIRST");

    if (scope === "inherited project") {
      menu.handleInput(save);
      menu.handleInput("\t");
    }

    menu.handleInput(remove);
    menu.handleInput(save);
    const saved = settings.load()[scope === "global" ? "global" : "project"];
    expect(saved?.hidden).toEqual([...hiddenByDefault, "status:middle"]);
    expect(saved?.footer[2]).toContain("status:first");
    expect(saved?.footer[2]).toContain("status:last");
  }
);

it.each(["rows", "contents", "picker"])(
  "does not retarget an edit in %s when its native row moves to another region",
  async (view) => {
    const fixture = await widgetHost();
    fixture.ui.setWidget("first", ["FIRST"]);
    fixture.ui.setWidget("second", ["SECOND"]);
    const { menu, settings } = menuFor(fixture);
    menu.handleInput(enter);
    if (view !== "rows") menu.handleInput(enter);
    if (view === "picker") menu.handleInput("a");
    menu.render(80);
    fixture.ui.setWidget("first", ["MOVED"], { placement: "belowEditor" });
    menu.handleInput(view === "picker" ? enter : remove);
    const text = plain(menu.render(200));
    expect(text).toContain("global (not set)");
    expect(text).toContain("Widgets › Above editor");
    expect(text).not.toContain("› Row");
    menu.handleInput(save);
    expect(settings.load().global?.aboveEditor).toEqual([["widget:second"]]);
    expect(settings.load().global?.belowEditor).toEqual([["widget:first"]]);
  }
);

it("keeps a nested row anchored when a preceding native row moves away", async () => {
  const fixture = await widgetHost();
  fixture.ui.setWidget("first", ["FIRST"]);
  fixture.ui.setWidget("second", ["SECOND"]);
  fixture.ui.setWidget("third", ["THIRD"]);
  const { menu, settings } = menuFor(fixture);
  menu.handleInput(enter);
  menu.handleInput(down);
  menu.handleInput(enter);
  menu.render(80);
  fixture.ui.setWidget("first", ["MOVED"], { placement: "belowEditor" });
  menu.handleInput(remove);
  menu.handleInput(save);
  expect(settings.load().global?.hidden).toEqual([...hiddenByDefault, "widget:second"]);
  expect(settings.load().global?.aboveEditor).toEqual([[], ["widget:third"]]);
});

it("keeps a separator anchored to its contributor when new statuses arrive", async () => {
  const fixture = await widgetHost();
  fixture.ui.setStatus("middle", "MIDDLE");
  fixture.ui.setStatus("last", "LAST");
  const { menu, settings } = menuFor(fixture);
  for (const key of footerStatusRow) menu.handleInput(key);
  menu.handleInput(down);
  menu.render(80);
  fixture.ui.setStatus("first", "FIRST");
  menu.handleInput(remove);
  menu.handleInput(save);
  expect(settings.load().global?.footer[2]).toEqual([
    "status:first",
    "separator",
    "status:last",
    "status:middle"
  ]);
});
