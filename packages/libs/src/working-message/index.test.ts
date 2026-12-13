import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
  initTheme,
  type ExtensionAPI,
  type KeybindingsManager,
  type Theme
} from "@earendil-works/pi-coding-agent";
import { getKeybindings, TuiMainScreen, type Component, type TUI } from "@earendil-works/pi-tui";
import { expect, it } from "vite-plus/test";

import { headlessTerminal } from "../validation/interactive-host/index.ts";
import { STEP_TIMEOUT_MS } from "../validation/pi-process/index.ts";
import { createSdkSession, createSdkWorkspace } from "../validation/sdk-session/index.ts";
import { registerWorkingMessage, type WorkingMessageHandle } from "./index.ts";

it("keeps a handle from an ended session from writing into the next session", async () => {
  const workspace = await createSdkWorkspace("pi-libs-working-message-");
  const shown: (string | undefined)[] = [];
  const ui = { setWorkingMessage: (text?: string) => void shown.push(text) };
  const handles: WorkingMessageHandle[] = [];

  const extension = (pi: ExtensionAPI) => {
    handles.push(
      registerWorkingMessage(pi, {
        id: "fixture.status",
        label: "Status",
        contributor: "fixture"
      })
    );
  };

  const first = await createSdkSession(workspace, { extensions: [extension], mode: "tui", ui });
  handles[0]?.setText("first");
  await first.session.extensionRunner.emit({ type: "session_shutdown", reason: "new" });
  await createSdkSession(workspace, { extensions: [extension], mode: "tui", ui });
  handles[1]?.setText("second");
  handles[0]?.setText("stale");

  expect(shown).toContain("first");
  expect(shown).not.toContain("stale");
  expect(shown.at(-1)).toBe("second");
});

type OrderViewFactory<T> = (
  tui: TUI,
  theme: Theme,
  keys: KeybindingsManager,
  done: (result: T) => void
) => Component | Promise<Component>;

async function openOrderView(options: { global: string; project: string; trusted: boolean }) {
  const workspace = await createSdkWorkspace("pi-libs-working-message-order-");
  const paths = {
    global: join(workspace.agentDir, "settings.json"),
    project: join(workspace.cwd, ".pi", "settings.json")
  };
  await mkdir(join(workspace.cwd, ".pi"), { recursive: true });
  await writeFile(paths.global, options.global);
  await writeFile(paths.project, options.project);
  initTheme();
  const tui = new TuiMainScreen({ ...headlessTerminal(), columns: 80, rows: 30 });
  const shown: (string | undefined)[] = [];
  let view: Component | undefined;

  async function custom<T>(factory: OrderViewFactory<T>) {
    const done = Promise.withResolvers<T>();
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const keys = getKeybindings() as KeybindingsManager;
    view = await factory(tui, session.extensionRunner.createContext().ui.theme, keys, done.resolve);

    return done.promise;
  }

  const extension = (pi: ExtensionAPI) => {
    const handles = ["b.one", "a.two"].map((id) =>
      registerWorkingMessage(pi, { id, label: id, contributor: "fixture" })
    );
    pi.on("session_start", () => {
      handles[0]?.setText("B");
      handles[1]?.setText("A");
    });
  };

  const { session } = await createSdkSession(workspace, {
    extensions: [extension],
    mode: "tui",
    projectTrusted: options.trusted,
    ui: { setWorkingMessage: (text?: string) => void shown.push(text), custom }
  });
  const opened = session.extensionRunner
    .getCommand("working-message")
    ?.handler("", session.extensionRunner.createCommandContext());
  await expect.poll(() => view, { timeout: STEP_TIMEOUT_MS }).toBeDefined();

  const send = (data: string) => view?.handleInput?.(data);
  const render = () => view?.render(80);

  const close = async () => {
    send("\x1b");
    await opened;
  };

  return { send, render, paths, shown, close };
}

const moveDown = "\x1b[1;2B";
const save = "\x13";
const nextScope = "\t";

it("saves the working-message order only to the chosen scope, never to an untrusted project", async () => {
  const project = '{"workingMessage":{"order":["b.one"]},"marker":1}';
  const untrusted = await openOrderView({ global: '{"keep":{"x":1}}', project, trusted: false });
  expect(untrusted.shown.at(-1)).toBe("A · B");
  const single = untrusted.render();
  untrusted.send(nextScope);
  expect(untrusted.render()).toEqual(single);
  untrusted.send(moveDown);
  untrusted.send(save);
  await untrusted.close();
  expect(await readFile(untrusted.paths.project, "utf8")).toBe(project);
  expect(JSON.parse(await readFile(untrusted.paths.global, "utf8"))).toEqual({
    keep: { x: 1 },
    workingMessage: { order: ["b.one", "a.two"] }
  });

  const global = '{"keep":1}';
  const trusted = await openOrderView({ global, project, trusted: true });
  expect(trusted.shown.at(-1)).toBe("B · A");
  trusted.send(moveDown);
  trusted.send(save);
  expect(await readFile(trusted.paths.global, "utf8")).toBe(global);
  const savedProject = await readFile(trusted.paths.project, "utf8");
  expect(JSON.parse(savedProject)).toEqual({
    workingMessage: { order: ["a.two", "b.one"] },
    marker: 1
  });
  trusted.send(nextScope);
  trusted.send(moveDown);
  trusted.send(save);
  await trusted.close();
  expect(await readFile(trusted.paths.project, "utf8")).toBe(savedProject);
  expect(JSON.parse(await readFile(trusted.paths.global, "utf8"))).toEqual({
    keep: 1,
    workingMessage: { order: ["b.one", "a.two"] }
  });
});
