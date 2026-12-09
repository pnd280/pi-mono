import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { stripTerminalSequences, type Component } from "@earendil-works/pi-tui";
import { hostFixture } from "@pi-mono/libs/validation/interactive-host";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import editorWidgets from "../src/index.ts";
import { defaultLayout } from "../src/layout.ts";

type Fixture = Awaited<ReturnType<typeof hostFixture>>;

const plain = (lines: readonly string[]) => lines.map(stripTerminalSequences).join("\n");

async function widgetHost(...args: Parameters<typeof hostFixture>): Promise<Fixture> {
  const fixture = await hostFixture(...args);
  onTestFinished(() => fixture.dispose());

  return fixture;
}

function writeSettings(path: string, settings: Record<string, unknown>): string {
  const source = JSON.stringify(settings);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, source);

  return source;
}

function select(menu: Component, label: string): void {
  const selected = new RegExp(`^\\s*→ ${label}(\\s|$)`, "m");
  for (let index = 0; index < 10 && !selected.test(plain(menu.render(200))); index++)
    menu.handleInput?.("\x1b[B");
  expect(plain(menu.render(200))).toMatch(selected);
}

function openMenu({ session, host }: Fixture) {
  const runner = session.extensionRunner;
  const command = runner.getCommand("widgets");
  if (!command) throw new Error("/widgets is not registered.");
  const editor = host.editorContainer.children[0];
  const abort = new AbortController();
  const opening = command.handler("", { ...runner.createCommandContext(), signal: abort.signal });
  onTestFinished(async () => {
    abort.abort();
    await opening;
  });

  const mounted = () =>
    vi.waitFor(
      () => {
        const menu = host.editorContainer.children[0];
        if (!menu || menu === editor) throw new Error("The /widgets menu is not mounted.");

        return menu;
      },
      { interval: 1, timeout: STEP_TIMEOUT_MS }
    );

  return { editor, opening, mounted };
}

it("keeps typing in the editor after a fullscreen click on the context widget, without writing settings", async () => {
  const fixture = await widgetHost([editorWidgets], "fullscreen");
  const { host, ui, session, terminal } = fixture;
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
  layout.footer = [[id]];
  const path = join(fixture.agentDir, "settings.json");
  const source = writeSettings(path, { "ext.pi-editor-widgets": { layout } });
  const start = vi.spyOn(host.renderer.terminal, "start");
  await fixture.bind();
  host.renderer.setFocus(host.editorContainer.children[0]!);
  host.renderer.start();
  onTestFinished(() => host.renderer.stop());
  const input = start.mock.calls[0]![0];

  const footer = () => {
    host.renderer.renderNow();

    return plain(host.footerContainer.render(terminal.columns));
  };

  const before = footer();
  expect(before).toContain("200k");
  input(`\x1b[<0;1;${terminal.rows}M`);
  input(`\x1b[<0;1;${terminal.rows}m`);
  expect(footer()).not.toBe(before);
  input("x");
  expect(ui.getEditorText()).toBe("x");
  expect(readFileSync(path, "utf8")).toBe(source);
});

it("closes a dirty /widgets draft on back at the root and restores the saved layout without saving", async () => {
  const fixture = await widgetHost([editorWidgets]);
  const globalPath = join(fixture.agentDir, "settings.json");
  const projectPath = join(fixture.directory, ".pi", "settings.json");
  const globalSource = writeSettings(globalPath, {
    marker: "global",
    "ext.pi-editor-widgets": { layout: defaultLayout() }
  });
  const projectSource = writeSettings(projectPath, {
    marker: "project",
    "ext.pi-editor-widgets": { layout: defaultLayout() }
  });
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
  expect(readFileSync(globalPath, "utf8")).toBe(globalSource);
  expect(readFileSync(projectPath, "utf8")).toBe(projectSource);
});
