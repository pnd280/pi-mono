import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import type * as OS from "node:os";
import { join } from "node:path";

import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type AgentSession,
  type ExtensionAPI,
  type ExtensionContext
} from "@earendil-works/pi-coding-agent";
import type * as FileRename from "@pi-mono/libs/file-rename";
import { joinInputChain } from "@pi-mono/libs/input-chain";
import { isolateEnvironment, STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { afterEach, expect, it, vi } from "vite-plus/test";

import promptManager from "../index.ts";
import { workspace } from "../src/test-fixture.ts";

const rename = vi.hoisted(() => ({
  hold: undefined as { reached: PromiseWithResolvers<void>; release: Promise<void> } | undefined,
  renamed: undefined as ((path: string) => void) | undefined
}));
const os = vi.hoisted(() => ({ release: undefined as string | undefined }));
vi.mock("node:os", async (importOriginal) => {
  const actual = await importOriginal<typeof OS>();
  const release = () => os.release ?? actual.release();

  return { ...actual, default: { ...actual, release }, release };
});
vi.mock("@pi-mono/libs/file-rename", async (importOriginal) => {
  const actual = await importOriginal<typeof FileRename>();

  return {
    ...actual,
    renameWithRetry: async (...args: Parameters<typeof actual.renameWithRetry>) => {
      const hold = rename.hold;
      rename.hold = undefined;

      if (hold) {
        hold.reached.resolve();
        await hold.release;
      }

      await actual.renameWithRetry(...args);
      rename.renamed?.(args[1]);
    }
  };
});

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  rename.renamed = undefined;
  os.release = undefined;

  try {
    for (const cleanup of cleanups.splice(0)) await cleanup();
  } finally {
    vi.unstubAllEnvs();
  }
});

async function host(mode: ExtensionContext["mode"], before?: (pi: ExtensionAPI) => void) {
  const fixture = await workspace();
  const resources: { session?: AgentSession } = {};
  cleanups.push(async () => {
    try {
      await resources.session?.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
    } finally {
      try {
        resources.session?.dispose();
      } finally {
        await rm(fixture.directory, { recursive: true, force: true });
      }
    }
  });
  await rm(join(fixture.agentDir, "pi-prompt-manager"), { recursive: true });
  if (mode !== "tui")
    await writeFile(
      join(fixture.agentDir, "settings.json"),
      JSON.stringify({ "ext.pi-prompt-manager": { historyRetention: "invalid" } })
    );
  isolateEnvironment(fixture.directory);
  const settingsManager = SettingsManager.inMemory({
    compaction: { enabled: false },
    retry: { enabled: false }
  });
  const resourceLoader = new DefaultResourceLoader({
    cwd: fixture.cwd,
    agentDir: fixture.agentDir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noThemes: true,
    noContextFiles: true,
    noPromptTemplates: true,
    extensionFactories: [
      (pi) => {
        before?.(pi);
        promptManager(pi);
      }
    ]
  });
  await resourceLoader.reload();
  expect(resourceLoader.getExtensions().errors).toEqual([]);
  const modelRuntime = await ModelRuntime.create({
    authPath: join(fixture.agentDir, "auth.json"),
    modelsPath: null,
    modelsStorePath: join(fixture.agentDir, "models-store.json"),
    refreshOnCreate: false,
    allowModelNetwork: false
  });
  const { session } = await createAgentSession({
    cwd: fixture.cwd,
    agentDir: fixture.agentDir,
    settingsManager,
    resourceLoader,
    modelRuntime,
    sessionManager: SessionManager.inMemory(fixture.cwd),
    noTools: "all"
  });
  resources.session = session;
  let editor = "exact draft";
  const notify = vi.fn();
  const ui = {
    ...session.extensionRunner.createContext().ui,
    getEditorText: () => editor,
    setEditorText: (text: string) => {
      editor = text;
    },
    notify
  };
  const errors: unknown[] = [];
  await session.bindExtensions({
    mode,
    uiContext: ui,
    onError: (error) => {
      errors.push(error);
    }
  });

  return { ...fixture, session, errors, notify, getEditor: () => editor };
}

it("does not register or touch feature storage/settings in RPC mode", async () => {
  const fixture = await host("rpc");
  expect(fixture.session.extensionRunner.getCommand("prompts")).toBeUndefined();
  expect(fixture.session.extensionRunner.getShortcuts({}).has("ctrl+r")).toBe(false);
  await fixture.session.extensionRunner.emitInput("not captured", undefined, "interactive");
  fixture.session.sessionManager.appendCustomMessageEntry("fixture", "not captured", false);
  await expect(readFile(join(fixture.agentDir, "pi-prompt-manager"))).rejects.toMatchObject({
    code: "ENOENT"
  });
  expect(fixture.notify).not.toHaveBeenCalled();
  expect(fixture.errors).toEqual([]);
});

function within<T>(promise: Promise<T>, step: string): Promise<T> {
  const deadline = AbortSignal.timeout(STEP_TIMEOUT_MS);

  return Promise.race([
    promise,
    new Promise<never>((_resolve, reject) => {
      deadline.addEventListener("abort", () => reject(new Error(`Timed out waiting for ${step}.`)));
    })
  ]);
}

it("drains a started draft commit before shutdown completes", async () => {
  const fixture = await host("tui");
  const runner = fixture.session.extensionRunner;
  const command = runner.getCommand("prompts");
  if (!command) throw new Error("/prompts is not registered.");
  const order: string[] = [];
  const reached = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  rename.hold = { reached, release: release.promise };
  const saving = command
    .handler("save", runner.createCommandContext())
    .then(() => order.push("saved"));
  let shutdown: Promise<unknown> = Promise.resolve();

  try {
    await within(
      Promise.race([
        reached.promise,
        saving.then(() => {
          throw new Error("The save settled before its rename started.");
        })
      ]),
      "the held rename"
    );
    shutdown = runner
      .emit({ type: "session_shutdown", reason: "quit" })
      .then(() => order.push("shut down"));
  } finally {
    release.resolve();
    await within(Promise.allSettled([saving, shutdown]), "the save and shutdown");
  }

  expect(order).toEqual(["saved", "shut down"]);
  expect(await fixture.repository.read("drafts")).toMatchObject({
    entries: [{ source: { text: "exact draft" } }]
  });
  await expect(readFile(join(fixture.storage, "drafts.json.lock"))).rejects.toMatchObject({
    code: "ENOENT"
  });
  expect(fixture.errors).toEqual([]);
});

it.runIf(process.platform === "linux")(
  "keeps private prompt text out of notifications when capture, storage, and the clipboard fail",
  async () => {
    const marker = "PRIVATE_MARKER_5e1d";
    const fixture = await host("tui");
    const runner = fixture.session.extensionRunner;
    const command = runner.getCommand("prompts");
    if (!command) throw new Error("/prompts is not registered.");
    const run = (args: string) => command.handler(args, runner.createCommandContext());
    const bin = join(fixture.directory, "bin");
    await mkdir(bin);
    const received = join(fixture.directory, "wl-copy-stdin");
    await writeFile(
      join(bin, "wl-copy"),
      `#!/bin/sh\nwhile IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line"; done > "$WL_COPY_OUT"\nexit 1\n`,
      { mode: 0o755 }
    );
    os.release = "6.1.0-fixture";
    vi.stubEnv("WL_COPY_OUT", received);
    vi.stubEnv("PATH", bin);
    vi.stubEnv("WAYLAND_DISPLAY", "wayland-fixture");
    vi.stubEnv("SSH_CONNECTION", undefined);
    vi.stubEnv("SSH_TTY", undefined);
    vi.stubEnv("WSL_DISTRO_NAME", undefined);

    await run(`drafts add ${marker}`);
    await run("drafts copy 1");
    await writeFile(join(fixture.storage, "drafts.json"), `{"${marker}"`);
    await run(`drafts add ${marker}`);
    await writeFile(join(fixture.storage, "history.json"), `{"${marker}"`);
    const warned = Promise.withResolvers<void>();
    fixture.notify.mockImplementation((_message: string, severity?: string) => {
      if (severity === "warning") warned.resolve();
    });
    await runner.emitInput(marker, undefined, "interactive");
    await within(warned.promise, "the capture warning");

    const messages = fixture.notify.mock.calls.map(([message]) => String(message));
    expect(messages).toEqual([
      "Draft saved.",
      expect.stringContaining("Native clipboard failed."),
      expect.stringContaining("invalid UTF-8 or JSON"),
      expect.stringContaining("could not be recorded")
    ]);
    for (const message of messages) expect(message).not.toContain(marker);
    expect(await readFile(received, "utf8")).toBe(`${marker}\n`);
    expect(fixture.errors).toEqual([]);
  }
);

it("captures only typed interactive input, without replay across reloads", async () => {
  const fixture = await host("tui", (pi) =>
    joinInputChain(pi, { id: "fixture-transform" }).transform(100, (event) =>
      event.text === "before" ? { action: "transform", text: "after" } : undefined
    )
  );

  const committed = (count: number) => {
    const done = Promise.withResolvers<void>();
    let seen = 0;

    rename.renamed = (path) => {
      if (path.endsWith("history.json") && ++seen === count) done.resolve();
    };

    return within(done.promise, `${count} history commits`);
  };

  const runner = fixture.session.extensionRunner;
  const captured = committed(3);
  fixture.session.sessionManager.appendMessage({
    role: "user",
    content: "existing user message",
    timestamp: Date.now()
  });
  await runner.emitInput("extension input", undefined, "extension");
  await runner.emitInput("before", undefined, "interactive");
  await runner.emitInput("steering", undefined, "interactive", "steer");
  await runner.emitInput("rpc input", undefined, "rpc");
  await runner.emitInput("follow-up", undefined, "interactive", "followUp");
  await captured;

  await fixture.session.reload();
  const reloaded = committed(1);
  await fixture.session.extensionRunner.emitInput("after reload", undefined, "interactive");
  await reloaded;

  const history = await fixture.repository.read("history");
  expect(history.status === "ready" && history.entries.map((item) => item.source.text)).toEqual([
    "after reload",
    "follow-up",
    "steering",
    "before"
  ]);
  expect(fixture.errors).toEqual([]);
});
