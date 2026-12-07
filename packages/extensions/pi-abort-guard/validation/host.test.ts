import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import {
  CustomEditor,
  type ExtensionFactory,
  type KeybindingsManager
} from "@earendil-works/pi-coding-agent";
import type { Component } from "@earendil-works/pi-tui";
import { hostFixture } from "@pi-mono/libs/validation/interactive-host";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { afterEach, expect, it, vi } from "vite-plus/test";

import abortGuard from "../index.ts";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type Operation = "run" | "compact" | "failed-compact" | "tree" | "failed-tree";

type Fixture = Awaited<ReturnType<typeof hostFixture>>;

type InputHost = Fixture["host"] & {
  ui: Fixture["host"]["ui"] & { getFocusedComponent(): Component | null };
  editor: CustomEditor;
  defaultEditor: CustomEditor;
  keybindings: KeybindingsManager;
  setupKeyHandlers(): void;
  setupExtensionShortcuts(runner: Fixture["session"]["extensionRunner"]): void;
};

async function fixture(before: ExtensionFactory[] = []) {
  const shortcut = vi.fn();
  const result = await hostFixture([
    ...before,
    abortGuard,
    (pi) => {
      pi.registerShortcut("ctrl+q", { handler: shortcut });
    }
  ]);
  let ready = false;
  const finishes: (() => void)[] = [];
  const settlements: Promise<unknown>[] = [];

  const track = <T>(operation: Promise<T>) => {
    settlements.push(Promise.allSettled([operation]));

    return operation;
  };

  const dispose = async () => {
    try {
      result.host.resetExtensionUI();
      await result.dispose();
    } finally {
      for (const finish of finishes) finish();
      await Promise.all(settlements);
    }
  };

  try {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const host = result.host as InputHost;
    host.setupKeyHandlers();
    const paste = vi.fn();
    host.defaultEditor.onPasteImage = paste;
    const workingMessage = vi.spyOn(result.ui, "setWorkingMessage");
    await result.bind();
    host.setupExtensionShortcuts(result.session.extensionRunner);
    host.keybindings.setUserBindings({ "app.interrupt": ["escape", "ctrl+q", "ctrl+v"] });
    const faux = fauxProvider();
    result.session.modelRuntime.registerNativeProvider(faux.provider);
    await result.session.setModel(faux.getModel());
    result.session.settingsManager.applyOverrides({
      compaction: { enabled: false, keepRecentTokens: 1 },
      retry: { enabled: false }
    });
    const abort = vi.spyOn(result.session, "abort");
    const press = (data = "\u001b") => host.ui.getFocusedComponent()?.handleInput?.(data);
    const hint = () => workingMessage.mock.lastCall?.[0];

    const begin = async (kind: Operation = "run") => {
      let entered = false;
      let finish!: () => void;
      const pending = new Promise<void>((resolve) => {
        finish = resolve;
      });
      finishes.push(finish);
      faux.setResponses([
        async (_context, options) => {
          options?.signal?.addEventListener("abort", finish, { once: true });
          entered = true;

          try {
            await pending;

            return kind.startsWith("failed")
              ? fauxAssistantMessage("", {
                  stopReason: "error",
                  errorMessage: "Offline summary failure"
                })
              : fauxAssistantMessage("Offline response");
          } finally {
            options?.signal?.removeEventListener("abort", finish);
          }
        }
      ]);
      if (kind.endsWith("compact"))
        faux.appendResponses([fauxAssistantMessage("Offline turn summary")]);

      const start = (): Promise<unknown> => {
        if (kind === "run") return result.session.prompt("Keep working");
        if (kind.endsWith("compact")) return result.session.compact();

        const target = result.session.sessionManager
          .getEntries()
          .find((entry) => entry.type === "message" && entry.message.role === "user");

        return result.session.navigateTree(target!.id, { summarize: true });
      };

      const operation = track(start());
      await vi.waitFor(() => expect(entered).toBe(true), { timeout: STEP_TIMEOUT_MS });

      return { operation, finish };
    };

    const armDuring = async (kind: Operation) => {
      const { operation, finish } = await begin(kind);
      const aborts = abort.mock.calls.length;
      press();
      expect(hint()).toBeDefined();
      expect(abort).toHaveBeenCalledTimes(aborts);
      finish();
      if (kind.startsWith("failed"))
        await expect(operation).rejects.toThrow("Offline summary failure");
      else await operation;
    };

    ready = true;

    return {
      ...result,
      dispose,
      track,
      host,
      shortcut,
      paste,
      abort,
      press,
      hint,
      begin,
      armDuring
    };
  } finally {
    if (!ready) await dispose();
  }
}

const label = "earlier editor";

const earlier: ExtensionFactory = (pi) => {
  pi.on("session_start", (_event, ctx) => {
    ctx.ui.setEditorComponent((tui, theme, keybindings) => {
      const editor = new CustomEditor(tui, theme, keybindings, { embedWorkingStatus: true });
      const render = editor.render.bind(editor);
      editor.render = (width) => [label, ...render(width)];

      return editor;
    });
  });
};

it("routes interrupts once and isolates confirmation across operations, reload, and sessions", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  const dispatch = vi.spyOn(CustomEditor.prototype, "handleInput");
  let current = await fixture([earlier]);

  const interruptTwice = async (prompt: Promise<unknown>) => {
    dispatch.mockClear();
    current.press();
    expect(dispatch).toHaveBeenCalledExactlyOnceWith("\u001b");
    expect(current.hint()).toBeDefined();
    expect(current.session.isStreaming).toBe(true);
    expect(current.abort).not.toHaveBeenCalled();
    dispatch.mockClear();
    current.press();
    expect(dispatch).toHaveBeenCalledExactlyOnceWith("\u001b");
    await prompt;
    expect(current.abort).toHaveBeenCalledTimes(1);
    expect(current.session.messages.at(-1)).toMatchObject({ stopReason: "aborted" });
  };

  try {
    expect(current.host.editor.render(80)[0]).toBe(label);
    const { operation: prompt } = await current.begin();
    current.press("\u0011");
    expect(current.shortcut).toHaveBeenCalledTimes(1);
    expect(current.hint()).toBeUndefined();
    current.press("\u0016");
    expect(current.paste).toHaveBeenCalledTimes(1);
    expect(current.hint()).toBeUndefined();

    current.press("/");
    await vi.waitFor(() => expect(current.host.editor.isShowingAutocomplete()).toBe(true), {
      timeout: STEP_TIMEOUT_MS
    });
    current.press();
    expect(current.host.editor.isShowingAutocomplete()).toBe(false);
    expect(current.hint()).toBeUndefined();
    current.host.editor.setText("");

    const dialog = current.ui.confirm("Continue?", "The dialog owns Escape");
    await vi.waitFor(
      () => expect(current.host.ui.getFocusedComponent()).not.toBe(current.host.editor),
      { timeout: STEP_TIMEOUT_MS }
    );
    current.press();
    expect(await dialog).toBe(false);
    expect(current.hint()).toBeUndefined();

    await interruptTwice(prompt);

    for (const operation of [
      "run",
      "failed-compact",
      "failed-tree",
      "compact",
      "failed-tree",
      "tree",
      "run",
      "failed-tree",
      "run",
      "failed-tree"
    ] as const)
      await current.armDuring(operation);

    await current.session.reload({ beforeSessionStart: () => current.host.resetExtensionUI() });
    await current.armDuring("run");

    await current.begin();
    current.press();
    expect(current.hint()).toBeDefined();
    await current.dispose();
    current = await fixture();
    await interruptTwice((await current.begin()).operation);
  } finally {
    await current.dispose();
  }
});
