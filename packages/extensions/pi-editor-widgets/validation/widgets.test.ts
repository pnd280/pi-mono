import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { SessionManager, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, type Component } from "@earendil-works/pi-tui";
import { hostFixture } from "@pi-mono/libs/validation/interactive-host";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import { refreshDelayMs } from "../src/git-changes.ts";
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

it("shows only the current session's widgets and statuses after /reload, /new, /resume, and a mode switch", async () => {
  const contributor = (pi: ExtensionAPI) =>
    pi.on("session_start", ({ reason }, ctx) => {
      ctx.ui.setWidget(`widget-${reason}`, [`WIDGET FROM ${reason.toUpperCase()}`]);
      ctx.ui.setStatus(`status-${reason}`, `STATUS FROM ${reason.toUpperCase()}`);
    });
  const fixture = await widgetHost([editorWidgets, contributor]);
  const { host, terminal } = fixture;
  terminal.rows = 40;
  const saved = SessionManager.create(fixture.directory, join(fixture.directory, "sessions"));
  saved.appendMessage({ role: "user", content: "earlier", timestamp: Date.now() });
  const savedPath = saved.getSessionFile()!;
  const { send } = await fixture.start();

  const expectOnly = (reason: string) => {
    host.renderer.renderNow();
    const text = plain(host.renderer.render(terminal.columns));
    for (const kind of ["WIDGET", "STATUS"])
      for (const other of ["STARTUP", "RELOAD", "NEW", "RESUME"])
        expect(text.split(`${kind} FROM ${other}`).length - 1).toBe(other === reason ? 1 : 0);
  };

  expectOnly("STARTUP");
  await fixture.reload();
  expectOnly("RELOAD");
  await fixture.newSession();
  expectOnly("NEW");
  await fixture.resume(savedPath);
  expectOnly("RESUME");
  expect(host.switchTuiMode("fullscreen")).toBe(true);
  expectOnly("RESUME");
  send("x");
  expect(fixture.ui.getEditorText()).toBe("x");
});

it.skipIf(process.platform === "win32")(
  "runs git only while Git changes is placed, and updates its counts without input",
  async () => {
    const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    const fixture = await widgetHost([editorWidgets]);
    const repo = fixture.directory;
    const git = (...args: string[]) =>
      execFileSync(realGit, ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo });
    git("init", "--quiet");
    writeFileSync(join(repo, ".git", "info", "exclude"), "/agent/\n/home/\n/bin/\n/git.log\n");
    writeFileSync(join(repo, "a.txt"), "one\ntwo\n");
    git("add", "a.txt");
    git("commit", "--quiet", "-m", "initial");
    writeFileSync(join(repo, "a.txt"), "one\nTWO\nthree\n");
    writeFileSync(join(repo, "b.txt"), "b\n");
    git("add", "b.txt");
    writeFileSync(join(repo, "c.txt"), "c\n");
    const log = join(repo, "git.log");
    const bin = join(repo, "bin");
    mkdirSync(bin);
    writeFileSync(
      join(bin, "git"),
      `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nexec '${realGit}' "$@"\n`
    );
    chmodSync(join(bin, "git"), 0o755);
    vi.stubEnv("PATH", `${bin}${delimiter}${process.env.PATH}`);
    const itemCalls = () =>
      (existsSync(log) ? readFileSync(log, "utf8") : "")
        .split("\n")
        .filter((line) => line !== "" && !line.includes("symbolic-ref"));
    const footer = () => plain(fixture.host.footerContainer.render(200));
    const waitForFooter = (text: string) =>
      vi.waitFor(() => expect(footer()).toContain(text), {
        interval: 20,
        timeout: STEP_TIMEOUT_MS
      });
    const gitStartSlackMs = 1000;
    const passRefreshDelay = () => sleep(refreshDelayMs + gitStartSlackMs);

    await fixture.bind();
    footer();
    await passRefreshDelay();
    footer();
    expect(itemCalls()).toEqual([]);

    const layout = defaultLayout();
    layout.hidden = [
      ...layout.footer.flat().filter((id) => id.startsWith("builtin:")),
      "builtin:no-session"
    ];
    layout.footer = [["builtin:git-changes"]];
    writeSettings(join(fixture.agentDir, "settings.json"), { "ext.pi-editor-widgets": { layout } });
    await fixture.reload();
    await waitForFooter("+2 -1  [+1]  U 1");
    expect(itemCalls()).toContain("--no-optional-locks diff --numstat --no-relative");
    git("add", "c.txt");
    await waitForFooter("+2 -1  [+2]");

    const open = openMenu(fixture);
    const menu = await open.mounted();
    for (const key of ["\x1b[B", "\x1b[B", "\r", "\r"]) menu.handleInput?.(key);
    select(menu, "Git changes");
    menu.handleInput?.("\x1b[3~");
    menu.handleInput?.("\x13");
    for (let index = 0; index < 3; index++) menu.handleInput?.("\x1b");
    await open.opening;
    expect(footer()).not.toContain("+2 -1");
    await passRefreshDelay();
    writeFileSync(log, "");
    writeFileSync(join(repo, "d.txt"), "d\n");
    git("add", "a.txt", "d.txt");
    await passRefreshDelay();
    footer();
    expect(itemCalls()).toEqual([]);
  }
);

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
