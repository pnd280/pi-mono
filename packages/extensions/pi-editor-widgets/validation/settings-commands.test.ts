import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import editorWidgets from "../src/index.ts";
import { defaultLayout } from "../src/layout.ts";
import { openMenu, plain, select, widgetHost } from "./fixture.ts";

it("keeps typing in the editor after a native click toggles a wrapped usage widget, without writing settings", async () => {
  const compact = "75k/200k (auto)";
  const verbose = "75k/200k (37.5%) (auto ~150k)";
  const fixture = await widgetHost([editorWidgets], "fullscreen");
  const { host, ui, session, terminal } = fixture;
  terminal.columns = 40;
  terminal.rows = 10;
  vi.spyOn(session, "getContextUsage").mockReturnValue({
    tokens: 75000,
    contextWindow: 200000,
    percent: 37.5
  });
  session.settingsManager.applyOverrides({ compaction: { enabled: true, reserveTokens: 50000 } });
  const id = "builtin:context";
  const layout = defaultLayout();
  layout.hidden = layout.footer
    .flat()
    .filter((candidate) => candidate.startsWith("builtin:") && candidate !== id);
  layout.footer = [["status:left", "separator", id]];
  const path = join(fixture.agentDir, "settings.json");
  mkdirSync(fixture.agentDir, { recursive: true });
  const source = JSON.stringify({ "ext.pi-editor-widgets": { layout } });
  writeFileSync(path, source);
  const start = vi.spyOn(host.renderer.terminal, "start");
  await fixture.bind();
  ui.setStatus("left", "L".repeat(32));
  host.renderer.setFocus(host.editorContainer.children[0]!);
  host.renderer.start();
  onTestFinished(() => host.renderer.stop());
  const input = start.mock.calls[0]![0];
  const footer = () => host.footerContainer.render(terminal.columns).map(stripTerminalSequences);

  const assertDisplay = (text: string) => {
    host.renderer.renderNow();
    expect(footer()).toEqual(["L".repeat(32), text]);
  };

  const press = `\x1b[<0;1;${terminal.rows}M`;
  const release = `\x1b[<0;1;${terminal.rows}m`;
  assertDisplay(compact);
  input(press);
  assertDisplay(compact);
  host.ui.requestRender();
  assertDisplay(compact);
  input(release);
  assertDisplay(verbose);
  input("x");
  expect(ui.getEditorText()).toBe("x");
  input(press);
  input(release);
  assertDisplay(compact);
  host.resetExtensionUI();
  await session.reload();
  expect(readFileSync(path, "utf8")).toBe(source);
});

it.each(["regular", "fullscreen"] as const)(
  "/widgets in %s saves the selected global draft and restores the project override on close",
  async (mode) => {
    const fixture = await widgetHost([editorWidgets], mode);
    const globalPath = join(fixture.agentDir, "settings.json");
    mkdirSync(fixture.agentDir, { recursive: true });
    mkdirSync(join(fixture.directory, ".pi"));
    const project = defaultLayout();
    project.aboveEditor = [["widget:project"]];
    writeFileSync(
      join(fixture.directory, ".pi/settings.json"),
      JSON.stringify({ "ext.pi-editor-widgets": { layout: project } })
    );
    await fixture.bind();
    fixture.ui.setWidget("project", ["PROJECT WIDGET"], { placement: "belowEditor" });
    expect(plain(fixture.host.widgetContainerAbove.render(80))).toContain("PROJECT WIDGET");
    const open = openMenu(fixture);
    const menu = await open.mounted();
    menu.handleInput?.("\t");
    menu.handleInput?.("\x13");
    expect(plain(fixture.host.widgetContainerAbove.render(80))).not.toContain("PROJECT WIDGET");
    expect(plain(fixture.host.widgetContainerBelow.render(80))).toContain("PROJECT WIDGET");
    const saved: unknown = JSON.parse(readFileSync(globalPath, "utf8"));
    expect(saved).toMatchObject({
      "ext.pi-editor-widgets": { layout: { aboveEditor: [], belowEditor: [["widget:project"]] } }
    });
    menu.handleInput?.("\x03");
    expect(fixture.host.editorContainer.children[0]).toBe(open.editor);
    await open.opening;
    expect(plain(fixture.host.widgetContainerAbove.render(80))).toContain("PROJECT WIDGET");
    expect(plain(fixture.host.widgetContainerBelow.render(80))).not.toContain("PROJECT WIDGET");
  }
);

it("closes /widgets on the first Ctrl+C after a native registration moves and restores the saved layout", async () => {
  const fixture = await widgetHost([editorWidgets]);
  const projectPath = join(fixture.directory, ".pi/settings.json");
  const project = defaultLayout();
  project.belowEditor = [["widget:saved"]];
  const source = JSON.stringify({ "ext.pi-editor-widgets": { layout: project } });
  mkdirSync(join(fixture.directory, ".pi"));
  writeFileSync(projectPath, source);
  await fixture.bind();
  fixture.ui.setWidget("saved", ["SAVED"]);
  fixture.ui.setWidget("moving", ["MOVING"]);
  const above = () => plain(fixture.host.widgetContainerAbove.render(80));
  const below = () => plain(fixture.host.widgetContainerBelow.render(80));
  expect(below()).toContain("SAVED");
  const open = openMenu(fixture);
  const menu = await open.mounted();
  menu.handleInput?.("\t");
  expect(above()).toContain("SAVED");
  expect(below()).not.toContain("SAVED");
  menu.handleInput?.("\r");
  menu.handleInput?.("\x1b[B");
  menu.handleInput?.("\r");
  menu.render(80);
  fixture.ui.setWidget("moving", ["MOVED"], { placement: "belowEditor" });
  menu.handleInput?.("\x03");
  expect(fixture.host.editorContainer.children[0]).toBe(open.editor);
  await open.opening;
  expect(above()).not.toContain("SAVED");
  expect(above()).not.toContain("MOVED");
  expect(below()).toContain("SAVED");
  expect(below()).toContain("MOVED");
  expect(readFileSync(projectPath, "utf8")).toBe(source);
  expect(() => readFileSync(join(fixture.agentDir, "settings.json"))).toThrow();
});

it("closes a dirty /widgets draft on back at the root and restores the saved layout without saving", async () => {
  const fixture = await widgetHost([editorWidgets]);
  await fixture.bind();
  fixture.ui.setWidget("moving", ["LIVE WIDGET"]);
  const above = () => plain(fixture.host.widgetContainerAbove.render(80));
  const footer = () => plain(fixture.host.footerContainer.render(80));
  const open = openMenu(fixture);
  const menu = await open.mounted();
  for (const key of ["\x1b[B", "\x1b[B", "\r", "a", "a"]) menu.handleInput?.(key);
  select(menu, "moving");
  menu.handleInput?.("\r");
  expect(footer()).toContain("LIVE WIDGET");
  for (let index = 0; index < 3; index++) menu.handleInput?.("\x1b");
  expect(fixture.host.editorContainer.children[0]).toBe(open.editor);
  await open.opening;
  expect(above()).toContain("LIVE WIDGET");
  expect(footer()).not.toContain("LIVE WIDGET");
  expect(() => readFileSync(join(fixture.agentDir, "settings.json"))).toThrow();
  expect(() => readFileSync(join(fixture.directory, ".pi/settings.json"))).toThrow();
});

it.each(["regular", "fullscreen"] as const)(
  "restores the live layout when a mounted %s menu is cancelled by the host",
  async (mode) => {
    const fixture = await widgetHost([editorWidgets], mode);
    await fixture.bind();
    fixture.ui.setWidget("live", () => ({ render: () => ["LIVE WIDGET"], invalidate() {} }));
    const open = openMenu(fixture);
    const menu = await open.mounted();
    menu.handleInput?.("\r");
    menu.handleInput?.("\r");
    menu.handleInput?.("\x1b[3~");
    expect(plain(fixture.host.widgetContainerAbove.render(80))).not.toContain("LIVE WIDGET");

    open.abort.abort();
    await open.opening;
    expect(fixture.host.editorContainer.children[0]).toBe(open.editor);
    expect(plain(fixture.host.widgetContainerAbove.render(80))).toContain("LIVE WIDGET");
    expect(() => readFileSync(`${fixture.agentDir}/settings.json`)).toThrow();
  }
);
