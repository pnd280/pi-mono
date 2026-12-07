import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  type AssistantMessage,
  type ToolResultMessage
} from "@earendil-works/pi-ai";
import {
  AgentSessionRuntime,
  createCodemodeExtension,
  createReadToolDefinition,
  CustomMessageComponent,
  defineTool,
  initTheme,
  InteractiveMode,
  isToolCallEventType,
  SessionManager,
  SettingsManager,
  ToolExecutionComponent,
  AgentSession,
  AssistantMessageComponent,
  type AgentSessionEvent,
  type ExtensionAPI,
  type InlineExtension,
  type ExtensionContext,
  type ToolDefinition
} from "@earendil-works/pi-coding-agent";
import {
  type Container,
  stripTerminalSequences,
  Text,
  TuiAltScreen,
  type TUI,
  visibleWidth
} from "@earendil-works/pi-tui";
import { formatDuration } from "@pi-mono/libs/tui/duration";
import { headlessTerminal } from "@pi-mono/libs/validation/interactive-host";
import { isolateEnvironment, STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { listingEntry, listingType } from "pi-nested-instructions/skill-listings";
import { expect, it, vi } from "vite-plus/test";

import { useStepPatchDeadline } from "../../validation/bounded-diff/index.ts";
import { observeFileMutations } from "../file-mutations/index.ts";
import toolDisplay from "../index.ts";
import { assistantMessage } from "../test-fixture.ts";
import { CALL_TYPE } from "../transcript/metadata.ts";
import { DisplaySession } from "../transcript/session.ts";
import { DisplayCollectors } from "./collection.ts";
import {
  hostHook,
  interactivePrototype,
  type Host,
  type RenderDefinition
} from "./compatibility.ts";
import { installHostIntegration as installHostHooks } from "./install.ts";
import { offlineSession } from "./test-fixture.ts";

function installHostIntegration(): (() => void) | undefined {
  const collection = new DisplayCollectors();
  const dispose = installHostHooks(collection);

  if (!dispose) {
    collection.dispose();

    return;
  }

  return () => {
    dispose();
    collection.dispose();
  };
}

// oxlint-disable-next-line typescript/no-unsafe-type-assertion, slop/no-chained-type-assertions
const host = InteractiveMode.prototype as unknown as {
  getRegisteredToolDefinition: (this: { session: AgentSession }, name: string) => RenderDefinition;
};

function readRow(session: AgentSession): ToolExecutionComponent {
  const definition = host.getRegisteredToolDefinition.call({ session }, "read");
  const ui = new TuiAltScreen(headlessTerminal());
  ui.stop();
  const row = new ToolExecutionComponent(
    "read",
    "read-1",
    { path: "example.txt" },
    { showImages: false },
    definition,
    ui,
    session.sessionManager.getCwd()
  );
  row.updateResult({
    content: [{ type: "text", text: "retained file content\n" }],
    isError: false
  });

  return row;
}

function interactiveHost(runtime: AgentSessionRuntime, tuiMode: TUI["mode"] = "fullscreen") {
  const mode = new InteractiveMode(runtime, { terminal: headlessTerminal(), tuiMode });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion, slop/no-chained-type-assertions
  const boundary = mode as unknown as Host & {
    ui: TUI;
    isInitialized: boolean;
    chatContainer: Container;
    footerDataProvider: { dispose(): void };
    renderSessionItems(items: unknown[]): void;
    renderSessionEntries(entries: ReturnType<SessionManager["buildContextEntries"]>): void;
    handleEvent(event: AgentSessionEvent): Promise<void>;
    hideThinkingBlock: boolean;
    updateThinkingBlockVisibility(): void;
    toggleThinkingBlockVisibility(): void;
  };
  boundary.ui.stop();
  boundary.isInitialized = true;

  return boundary;
}

type Tui = ReturnType<typeof interactiveHost>;

function text(row: ToolExecutionComponent | AssistantMessageComponent): string {
  return row.render(80).map(stripTerminalSequences).join("\n");
}

function transcriptText(tui: Tui): string {
  return tui.chatContainer.render(100).map(stripTerminalSequences).join("\n");
}

function toolRows(tui: Tui): ToolExecutionComponent[] {
  return tui.chatContainer.children.filter((child) => child instanceof ToolExecutionComponent);
}

function replay(tui: Tui, session: AgentSession): void {
  tui.chatContainer.clear();
  tui.renderSessionEntries(session.sessionManager.buildContextEntries());
}

function toolResult(
  toolCallId: string,
  toolName: string,
  content: string | ToolResultMessage["content"],
  isError = false,
  timestamp = 2
) {
  return {
    role: "toolResult" as const,
    toolCallId,
    toolName,
    content: typeof content === "string" ? [{ type: "text" as const, text: content }] : content,
    isError,
    timestamp
  };
}

async function stream(tui: Tui, message: AssistantMessage, session?: AgentSession) {
  session?.sessionManager.appendMessage(message);
  await tui.handleEvent({ type: "message_start", message });
  for (const [contentIndex, toolCall] of message.content.entries())
    if (toolCall.type === "toolCall")
      await tui.handleEvent({
        type: "message_update",
        message,
        assistantMessageEvent: { type: "toolcall_end", contentIndex, toolCall, partial: message }
      });
  await tui.handleEvent({ type: "message_end", message });
}

function eachView(
  tui: Tui,
  session: AgentSession,
  check: (rendered: string, expanded: boolean) => void
): void {
  for (const replayed of [false, true]) {
    if (replayed) replay(tui, session);
    const row = toolRows(tui)[0]!;

    for (const expanded of [false, true]) {
      row.setExpanded(expanded);
      check(text(row), expanded);
    }
  }
}

function executionEnd(
  toolCallId: string,
  toolName: string,
  result: unknown,
  isError: boolean
): AgentSessionEvent {
  return { type: "tool_execution_end", toolCallId, toolName, result, isError };
}

function tool(session: AgentSession, name: string) {
  const found = session.agent.state.tools.find((value) => value.name === name);
  if (!found) throw new Error(`Missing ${name}`);

  return found;
}

function bind(session: AgentSession, notify?: ExtensionContext["ui"]["notify"]) {
  return session.bindExtensions({
    mode: "tui",
    ...(notify ? { uiContext: { ...session.extensionRunner.createContext().ui, notify } } : {}),
    onError: (error) => {
      throw new Error(error.error);
    }
  });
}

function saved(session: AgentSession, type: string): unknown[] {
  return session.sessionManager
    .getEntries()
    .flatMap((entry) => (entry.type === "custom" && entry.customType === type ? [entry.data] : []));
}

function fact(toolCallId: string, facts: Record<string, unknown> = {}) {
  return { entry: expect.any(String) as unknown, toolCallId, operation: true, ...facts };
}

function toolResults(session: AgentSession) {
  return session.sessionManager
    .getEntries()
    .flatMap((entry) =>
      entry.type === "message" && entry.message.role === "toolResult" ? [entry.message] : []
    );
}

async function fauxModel(
  session: AgentSession,
  provider: string,
  turn?: ReturnType<typeof fauxToolCall>[],
  input?: ["text"]
) {
  const model = input ? { id: "text-only", input } : { id: "offline" };
  const faux = fauxProvider({ provider, models: [model] });
  session.modelRuntime.registerNativeProvider(faux.provider);
  await session.modelRuntime.refresh({ allowNetwork: false });
  await session.setModel(faux.getModel());
  if (turn) faux.setResponses([fauxAssistantMessage(turn), fauxAssistantMessage("done")]);

  return faux;
}

function preserveRegistry(session: AgentSession): () => void {
  const tools = structuredClone(session.getAllTools());
  const definitions = tools.map(({ name }) => {
    const definition = session.getToolDefinition(name);

    return { name, definition, fields: { ...definition } };
  });
  const active = [...session.agent.state.tools];
  const prompt = session.systemPrompt;

  return () => {
    expect(session.getAllTools()).toEqual(tools);

    for (const { name, definition, fields } of definitions) {
      expect(session.getToolDefinition(name)).toBe(definition);
      expect(definition).toEqual(fields);
      const view = host.getRegisteredToolDefinition.call({ session }, name);
      if (!view || !("execute" in view)) throw new Error("Expected execution definition");
      expect(view.execute === definition?.execute).toBe(true);
      expect(view.parameters).toBe(definition?.parameters);
      expect(view.promptSnippet).toBe(definition?.promptSnippet);
      expect(view.promptGuidelines).toBe(definition?.promptGuidelines);
      expect(view.prepareArguments).toBe(definition?.prepareArguments);
      expect(view.constrainedSampling).toBe(definition?.constrainedSampling);
    }

    expect(session.getActiveToolNames()).toEqual(active.map(({ name }) => name));
    session.agent.state.tools.forEach((tool, index) => {
      expect(tool).toBe(active[index]);
    });
    expect(session.systemPrompt).toBe(prompt);
  };
}

const SHELL_MARKER = "TOOL_DISPLAY_SHELL";

async function withSession(
  run: (fixture: {
    session: AgentSession;
    extensionFactories: ((pi: ExtensionAPI) => void)[];
    assertNoRegistration: () => void;
    tui: (mode?: TUI["mode"]) => Tui;
  }) => Promise<void>,
  {
    display,
    baseToolsOverride,
    builtins = [],
    persisted = false,
    project
  }: {
    display?: unknown;
    baseToolsOverride?: ConstructorParameters<typeof AgentSession>[0]["baseToolsOverride"];
    builtins?: readonly InlineExtension[];
    persisted?: boolean;
    project?: unknown;
  } = {}
): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "pi-tool-display-"));
  const agentDir = join(directory, "agent");
  isolateEnvironment(directory);
  const registrations: ReturnType<typeof vi.spyOn>[] = [];
  const extensionFactories = [
    (pi: ExtensionAPI) => {
      registrations.push(vi.spyOn(pi, "registerTool"), vi.spyOn(pi, "setActiveTools"));
      toolDisplay(pi);
    }
  ];
  const hosts: Tui[] = [];
  let session: AgentSession | undefined;
  let replaced: AgentSession | undefined;

  try {
    const shellPath = join(directory, "configured-shell");
    if (process.platform !== "win32")
      await writeFile(
        shellPath,
        `#!/bin/bash\nexport ${SHELL_MARKER}=configured\nexec /bin/bash "$@"\n`,
        { mode: 0o755 }
      );
    const settings = {
      ...(process.platform === "win32" ? {} : { shellPath }),
      shellCommandPrefix: "export TOOL_DISPLAY_TEST=preserved",
      images: { autoResize: false },
      "ext.pi-tool-display":
        display !== null && typeof display === "object"
          ? { collapsedMode: "compact", ...display }
          : (display ?? { collapsedMode: "compact" })
    };
    let settingsManager = SettingsManager.inMemory(settings);

    if (project !== undefined) {
      await mkdir(join(directory, ".pi"), { recursive: true });
      await mkdir(agentDir, { recursive: true });
      await writeFile(join(agentDir, "settings.json"), JSON.stringify(settings));
      await writeFile(
        join(directory, ".pi", "settings.json"),
        JSON.stringify({ "ext.pi-tool-display": project })
      );
      settingsManager = SettingsManager.create(directory, agentDir, { projectTrusted: false });
    }

    const created = await offlineSession({
      cwd: directory,
      agentDir,
      settingsManager,
      sessionManager: persisted
        ? SessionManager.create(directory, join(directory, "sessions"))
        : SessionManager.inMemory(directory),
      additionalExtensionPaths: builtins.map(({ name }) => `builtin:${name}`),
      extensionFactories: [
        ...builtins,
        (pi) => {
          for (const factory of extensionFactories) factory(pi);
        }
      ]
    });
    const { resourceLoader, modelRuntime } = created;
    session = created.session;

    if (baseToolsOverride) {
      replaced = created.session;
      session = new AgentSession({
        agent: created.session.agent,
        sessionManager: created.session.sessionManager,
        settingsManager,
        resourceLoader,
        modelRuntime,
        cwd: directory,
        baseToolsOverride
      });
    }

    const runtime = new AgentSessionRuntime(
      session,
      { cwd: directory, agentDir, modelRuntime, settingsManager, resourceLoader, diagnostics: [] },
      () => Promise.reject(new Error("The test host does not replace its session."))
    );
    initTheme("dark", false);
    await run({
      session,
      extensionFactories,
      assertNoRegistration: () => {
        expect(registrations.length).toBeGreaterThan(0);
        for (const registration of registrations) expect(registration).not.toHaveBeenCalled();
      },
      tui: (mode) => {
        const created = interactiveHost(runtime, mode);
        hosts.push(created);

        return created;
      }
    });
  } finally {
    try {
      for (const created of hosts) created.footerDataProvider.dispose();
      await session?.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
    } finally {
      try {
        session?.dispose();
        replaced?.dispose();
      } finally {
        vi.unstubAllEnvs();
        await rm(directory, { recursive: true, force: true });
      }
    }
  }
}

it("preserves restored cards, native binding, and registries through initialization, two reconstructed reloads, dynamic owners, and removal", async () => {
  const originalLookup = host.getRegisteredToolDefinition;
  await withSession(
    async ({ session, tui: createTui, extensionFactories, assertNoRegistration }) => {
      const nativeRead = session.getToolDefinition("read");
      const originalShell = session.getToolDefinition("bash")!;
      let assertPreserved = preserveRegistry(session);
      expect(text(readRow(session))).toContain("• Read example.txt");
      assertPreserved();
      const tui = createTui();
      tui.renderSessionItems([]);
      expect(session.getToolDefinition("read")).toBe(nativeRead);
      expect(session.getToolDefinition("bash")).not.toBe(originalShell);
      await bind(session);
      assertPreserved = preserveRegistry(session);
      assertNoRegistration();
      const activeNames = session.getActiveToolNames();
      expect(activeNames).not.toContain("grep");
      expect(session.getToolDefinition("grep")).toBeDefined();
      let restored: ToolExecutionComponent | undefined;
      const reload = () =>
        session.reload({
          beforeSessionStart: () => {
            tui.chatContainer.clear();
            tui.renderSessionItems([]);
            assertPreserved = preserveRegistry(session);
            restored = readRow(session);
            assertPreserved();
          }
        });

      for (let count = 0; count < 2; count++) {
        await reload();
        assertPreserved();
        assertNoRegistration();
        restored!.invalidate();
        expect(text(restored!)).toContain("• Read example.txt");
        expect(session.getActiveToolNames()).toEqual(activeNames);
        const command = 'printf "%s" "$TOOL_DISPLAY_TEST"';
        expect((await tool(session, "bash").execute("direct", { command })).content).toEqual([
          { type: "text", text: "preserved" }
        ]);
      }

      const ownerExecute = vi.fn(async () => ({
        content: [{ type: "text" as const, text: "owner implementation" }],
        details: undefined
      }));
      const ownerRender = () => new Text("owner rendering");
      extensionFactories.push((pi) => {
        pi.on("session_start", () => {
          pi.registerTool({ ...originalShell, execute: ownerExecute, renderCall: ownerRender });
        });
      });
      await session.reload();
      expect(session.getToolDefinition("bash")).toMatchObject({ execute: ownerExecute });
      expect(host.getRegisteredToolDefinition.call({ session }, "bash")?.renderCall).toBe(
        ownerRender
      );
      expect(
        (await tool(session, "bash").execute("owner-call", { command: "anything" })).content
      ).toEqual([{ type: "text", text: "owner implementation" }]);
      expect(saved(session, CALL_TYPE)).toEqual([]);
      extensionFactories.length = 0;
      await session.reload({
        beforeSessionStart: () => {
          assertPreserved = preserveRegistry(session);
        }
      });
      assertPreserved();
      expect(host.getRegisteredToolDefinition).toBe(originalLookup);
      expect(host.getRegisteredToolDefinition.call({ session }, "bash")?.renderShell).not.toBe(
        "self"
      );
      expect(text(readRow(session))).not.toContain("• Read example.txt");
      expect(session.getActiveToolNames()).toEqual(activeNames);
    }
  );
});

it("ignores an invalid untrusted project section until the project is trusted", async () => {
  await withSession(
    async ({ session, tui: createTui }) => {
      const tui = createTui();
      const notify = vi.fn<ExtensionContext["ui"]["notify"]>();
      const history = [
        assistantMessage([fauxToolCall("read", { path: "example.txt" }, { id: "trusted-read" })]),
        toolResult("trusted-read", "read", "retained file content")
      ];

      const attachedRow = () => {
        tui.chatContainer.clear();
        tui.renderSessionItems(history);
        const rows = toolRows(tui);
        expect(rows).toHaveLength(1);

        return text(rows[0]!);
      };

      tui.renderSessionItems([]);
      await bind(session, notify);
      expect(attachedRow()).toContain("• Read example.txt");
      expect(notify).not.toHaveBeenCalled();
      session.settingsManager.setProjectTrusted(true);
      await session.reload();
      expect(attachedRow()).not.toContain("• Read example.txt");
      expect(notify).toHaveBeenCalledWith(
        expect.stringContaining(
          `${join(session.sessionManager.getCwd(), ".pi", "settings.json")}: invalid ext.pi-tool-display.showParameters`
        ),
        "warning"
      );
    },
    { project: { showParameters: "invalid" } }
  );
});

it.each(["removal", "reconstruction"])(
  "preserves later row wrappers and native expansion after %s",
  async (transition) => {
    await withSession(async ({ session, tui: createTui }) => {
      const tui = createTui();
      const history = [
        assistantMessage([
          fauxToolCall("read", { path: "a.ts" }, { id: "first" }),
          fauxToolCall("read", { path: "b.ts" }, { id: "second" })
        ]),
        ...["first", "second"].map((id) => toolResult(id, "read", "retained body"))
      ];
      tui.renderSessionItems(history);
      const rows = toolRows(tui);
      const sibling = rows[1]!;
      const retainedRender = sibling.render.bind(sibling);
      const retainedMouse = sibling.handleMouse.bind(sibling);
      const retainedExpansion = sibling.setExpanded.bind(sibling);
      const render = vi.fn((width: number) => retainedRender(width));
      const mouse = vi.fn((event: Parameters<typeof sibling.handleMouse>[0]) =>
        retainedMouse(event)
      );
      const setExpanded = vi.fn((expanded: boolean) => retainedExpansion(expanded));
      sibling.render = render;
      sibling.handleMouse = mouse;
      sibling.setExpanded = setExpanded;
      expect(text(sibling)).toBe("  └ Read b.ts");
      sibling.setExpanded(true);
      expect(rows.every((row) => text(row).includes("retained body"))).toBe(true);
      sibling.setExpanded(false);
      setExpanded.mockClear();

      if (transition === "removal")
        await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
      else {
        tui.chatContainer.clear();
        tui.renderSessionItems(history);
      }

      expect(sibling.render === render).toBe(true);
      expect(sibling.handleMouse === mouse).toBe(true);
      expect(sibling.setExpanded === setExpanded).toBe(true);
      expect(sibling.render(80)[0]).toBe("");
      sibling.handleMouse({
        type: "click",
        button: "left",
        x: 5,
        y: 1,
        screenX: 5,
        screenY: 1,
        width: 80,
        height: 2,
        shift: false,
        alt: false,
        ctrl: false
      });
      expect(setExpanded).toHaveBeenCalledExactlyOnceWith(true);
      expect(text(sibling)).toContain("retained body");
      expect(text(rows[0]!)).not.toContain("retained body");
      if (transition === "reconstruction")
        for (const row of toolRows(tui)) expect(text(row)).not.toContain("retained body");
    });
  }
);

it.each(["removal", "reconstruction"])(
  "keeps pending host events inert after %s",
  async (transition) => {
    await withSession(async ({ tui: createTui }) => {
      const tui = createTui();
      tui.renderSessionItems([]);
      const pending = tui.handleEvent({
        type: "message_start",
        message: assistantMessage([{ type: "text", text: "Outgoing assistant" }])
      });
      const outgoing = tui.streamingComponent!;
      let replacement: Promise<void> | undefined;
      let incoming: AssistantMessageComponent | undefined;

      if (transition === "removal") interactivePrototype()[hostHook]!();
      else {
        tui.chatContainer.clear();
        tui.renderSessionItems([]);
        replacement = tui.handleEvent({
          type: "message_start",
          message: assistantMessage([{ type: "text", text: "Incoming assistant" }], 2)
        });
        incoming = tui.streamingComponent;
      }

      await pending;
      await replacement;

      if (incoming) {
        expect(text(incoming)).toContain("• Incoming assistant");
        interactivePrototype()[hostHook]!();
        incoming.invalidate();
        expect(text(incoming)).not.toContain("•");
      }

      outgoing.invalidate();
      expect(text(outgoing)).toContain("Outgoing assistant");
      expect(text(outgoing)).not.toContain("•");
    });
  }
);

it("preserves native construction settings when settings change before TUI binding", async () => {
  await withSession(async ({ session, tui: createTui }) => {
    const args = { command: `printf "%s|%s" "$TOOL_DISPLAY_TEST" "$${SHELL_MARKER}"; exit 3` };
    const output = `preserved|${process.platform === "win32" ? "" : "configured"}`;
    session.settingsManager.setShellCommandPrefix("export TOOL_DISPLAY_TEST=changed");
    const expected = await tool(session, "bash").execute("original-settings", args);
    expect(expected.content).toEqual([
      { type: "text", text: `${output}\n\nCommand exited with code 3` }
    ]);
    const tui = createTui();
    tui.renderSessionItems([]);
    await bind(session);
    const message = assistantMessage([fauxToolCall("bash", args, { id: "observed-settings" })]);
    session.sessionManager.appendMessage(message);
    await tui.handleEvent({ type: "message_start", message });
    await tui.handleEvent({ type: "message_end", message });
    const result = await tool(session, "bash").execute("observed-settings", args);
    expect(result).toEqual({
      ...expected,
      structuredContent: {
        output,
        truncated: false,
        exit_code: 3,
        wall_time_seconds: expect.any(Number) as unknown
      }
    });
    await tui.handleEvent(executionEnd("observed-settings", "bash", result, true));
    await tui.handleEvent({
      type: "message_end",
      message: toolResult("observed-settings", "bash", result.content, true)
    });
    expect(saved(session, CALL_TYPE)).toEqual([fact("observed-settings", { exitCode: 3 })]);
  });
});

it("keeps a replaced collector from updating or persisting into the replacement session", async () => {
  await withSession(async ({ session, tui: createTui }) => {
    const tui = createTui();
    tui.renderSessionItems([]);
    await bind(session);

    const run = async (id: string) => {
      const args = { command: "exit 3" };
      await stream(tui, assistantMessage([fauxToolCall("bash", args, { id })]), session);
      const result = await tool(session, "bash").execute(id, args);
      await tui.handleEvent(executionEnd(id, "bash", result, true));

      return toolResult(id, "bash", result.content, true);
    };

    const outgoing = await run("outgoing");
    session.sessionManager.newSession();
    tui.chatContainer.clear();
    tui.renderSessionItems([]);
    await tui.handleEvent({ type: "message_end", message: outgoing });
    expect(saved(session, CALL_TYPE)).toEqual([]);
    expect(toolRows(tui)).toEqual([]);
    const incoming = await run("incoming");
    await tui.handleEvent({ type: "message_end", message: incoming });
    expect(saved(session, CALL_TYPE)).toEqual([fact("incoming", { exitCode: 3 })]);
  });
});

it.each(["observation", "session-entry"] as const)(
  "preserves a native result and thrown error when %s fails",
  async (failure) => {
    await withSession(
      async ({ session, assertNoRegistration }) => {
        const manager = session.sessionManager;
        const args = { command: 'printf "%s" "$TOOL_DISPLAY_TEST"; exit 3' };
        const expected = await tool(session, "bash").execute("original-result", args);
        const path = join(manager.getCwd(), "blocked");
        await mkdir(path);
        const writeArgs = { path, content: "cannot replace a directory" };
        const originalError = await tool(session, "write")
          .execute("original-error", writeArgs)
          .catch((error: unknown) => error);
        if (!(originalError instanceof Error)) throw new Error("Expected native write error");
        expect(originalError.message).toContain("EISDIR");

        const fail = () => {
          throw new Error("display failure");
        };

        const callbacks = { started: vi.fn(fail), fact: vi.fn(fail), preview: vi.fn(fail) };
        // oxlint-disable-next-line typescript/unbound-method
        const begin = DisplaySession.prototype.beginObservation;
        const observation = vi.spyOn(DisplaySession.prototype, "beginObservation");
        const append = manager.appendCustomEntry.bind(manager);
        const writes = vi.spyOn(manager, "appendCustomEntry");
        const notify = vi.fn<ExtensionContext["ui"]["notify"]>();
        const results: Extract<AgentSessionEvent, { type: "tool_execution_end" }>[] = [];
        const unsubscribe = session.subscribe((event) => {
          if (event.type === "tool_execution_end") results.push(event);
        });

        try {
          if (failure === "observation")
            observation.mockImplementation(function (this: DisplaySession, id, adapter) {
              return begin.call(this, id, adapter) ? callbacks : undefined;
            });
          if (failure === "session-entry")
            writes.mockImplementation((type, data) => {
              if (type === CALL_TYPE) return fail();

              return append(type, data);
            });

          await bind(session, notify);
          await fauxModel(session, "display-failure", [
            fauxToolCall("bash", args, { id: "native-result" }),
            fauxToolCall("write", writeArgs, { id: "native-error" })
          ]);
          await session.prompt("Run the native calls");
          const returned = results.find((event) => event.toolCallId === "native-result");
          expect(returned?.isError).toBe(true);
          expect(returned?.result).toEqual({
            ...expected,
            structuredContent: {
              output: "preserved",
              truncated: false,
              exit_code: 3,
              wall_time_seconds: expect.any(Number) as unknown
            }
          });
          expect(results.find((event) => event.toolCallId === "native-error")).toMatchObject({
            isError: true,
            result: { content: [{ type: "text", text: originalError.message }] }
          });
          expect(toolResults(session).map(({ content }) => content)).toEqual([
            expected.content,
            [{ type: "text", text: originalError.message }]
          ]);

          if (failure === "observation") {
            expect(callbacks.started).toHaveBeenCalled();
            expect(callbacks.fact).toHaveBeenCalled();
            expect(callbacks.preview).toHaveBeenCalled();
          } else {
            expect(writes).toHaveBeenCalledWith(
              CALL_TYPE,
              expect.objectContaining({ toolCallId: "native-result", exitCode: 3 })
            );
            expect(saved(session, CALL_TYPE)).toEqual([]);
            await vi.waitFor(
              () =>
                expect(notify).toHaveBeenCalledWith(
                  expect.stringContaining("call record not saved: the session write failed."),
                  "warning"
                ),
              { timeout: STEP_TIMEOUT_MS }
            );
          }

          assertNoRegistration();
        } finally {
          unsubscribe();
          observation.mockRestore();
          writes.mockRestore();
        }
      },
      { persisted: true }
    );
  }
);

it("keeps real SDK base overrides generic despite their builtin source label", async () => {
  const execute = vi.fn(async () => ({
    content: [{ type: "text" as const, text: "SDK read" }],
    details: undefined
  }));
  const base = createReadToolDefinition("/unused");
  await withSession(
    async ({ session, tui: createTui }) => {
      expect(session.getAllTools().find((tool) => tool.name === "read")?.sourceInfo.source).toBe(
        "builtin"
      );
      const original = session.getToolDefinition("read");
      const tui = createTui();
      tui.renderSessionItems([
        assistantMessage([fauxToolCall("read", { path: "not-a-native-path" }, { id: "sdk" })])
      ]);
      expect(session.getToolDefinition("read")).toBe(original);
      const row = toolRows(tui)[0]!;
      expect(text(row)).toContain("Call outcome unavailable read(");
      expect(text(row)).not.toContain("Explored");
      expect(
        (await session.agent.state.tools[0]!.execute("sdk", { path: "not-a-native-path" })).content
      ).toEqual([{ type: "text", text: "SDK read" }]);
      expect(execute).toHaveBeenCalledOnce();
    },
    {
      baseToolsOverride: {
        read: {
          name: "read",
          label: base.label,
          description: base.description,
          parameters: base.parameters,
          execute
        }
      }
    }
  );
});

it("avoids native observation of live calls for a generic override", async () => {
  await withSession(
    async ({ session }) => {
      const shellArgs = { command: 'printf "%s" "$TOOL_DISPLAY_TEST"; exit 3' };
      const writeArgs = { path: "new.txt", content: "unchanged execution" };
      const expected = await tool(session, "bash").execute("original-result", shellArgs);
      await bind(session);
      await fauxModel(session, "display-override", [
        fauxToolCall("bash", shellArgs, { id: "override-shell" }),
        fauxToolCall("write", writeArgs, { id: "override-write" })
      ]);
      await session.prompt("Run the native calls");
      expect(toolResults(session)).toMatchObject([
        { toolCallId: "override-shell", isError: true, content: expected.content },
        { toolCallId: "override-write", isError: false }
      ]);
      expect(await readFile(join(session.sessionManager.getCwd(), writeArgs.path), "utf8")).toBe(
        writeArgs.content
      );
      expect(saved(session, CALL_TYPE)).toEqual([]);
      await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
      expect(saved(session, CALL_TYPE)).toEqual([]);
    },
    {
      display: {
        rendererOverrides: Object.fromEntries(
          ["read", "bash", "powershell", "edit", "write"].map((name) => [name, "generic"])
        )
      }
    }
  );
});

it("preserves later in-place native wrappers when removing observation", async () => {
  await withSession(async ({ session, tui }) => {
    tui().renderSessionItems([]);
    const definition = session.getToolDefinition("bash")!;
    const execute = definition.execute.bind(definition);
    const laterExecute = vi.fn((...args: Parameters<typeof execute>) => execute(...args));
    definition.execute = laterExecute;
    await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
    expect(session.getToolDefinition("bash")?.execute === laterExecute).toBe(true);
    expect(
      (await tool(session, "bash").execute("after-removal", { command: "printf retained" })).content
    ).toEqual([{ type: "text", text: "retained" }]);
    expect(laterExecute).toHaveBeenCalledOnce();
  });
});

it("leaves another mutation subscriber active after display shutdown", async () => {
  useStepPatchDeadline();
  await withSession(async ({ session, tui: createTui }) => {
    const tui = createTui();
    const changes: string[] = [];
    const subscriber = observeFileMutations({
      eligible: (candidate) => candidate.sessionManager === session.sessionManager,
      begin: () => ({
        maxSourceBytes: 1024,
        completed: (mutation) => {
          if (mutation.after.status === "ready") changes.push(mutation.after.text);
        }
      })
    });

    try {
      tui.renderSessionItems([]);
      subscriber.bind(session.sessionManager);
      const args = { path: "shared.txt", content: "display and summary" };
      const call = fauxToolCall("write", args, { id: "shared-write" });
      await stream(tui, assistantMessage([call]), session);
      await tool(session, "write").execute(call.id, args);
      expect(changes).toEqual([args.content]);

      await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
      await tool(session, "write").execute("after-display", {
        ...args,
        content: "summary remains"
      });
      expect(changes).toEqual([args.content, "summary remains"]);
      subscriber.dispose();
      await tool(session, "write").execute("after-both", { ...args, content: "no observers" });
      expect(changes).toHaveLength(2);
    } finally {
      subscriber.dispose();
    }
  });
});

it.each(["thinking", "tool"])(
  "binds buffered calls before Pi creates their rows during a %s update",
  async (update) => {
    await withSession(async ({ tui: createTui }) => {
      const tui = createTui();
      const thought = { type: "thinking" as const, thinking: "Buffered thinking" };
      const messages = [
        assistantMessage(
          [
            ...(update === "thinking" ? [thought] : []),
            fauxToolCall("bash", { command: "echo first" }, { id: "shell-1" }),
            fauxToolCall("bash", { command: "echo second" }, { id: "shell-2" }),
            fauxToolCall("read", { path: "src/types.ts" }, { id: "read-1" })
          ],
          1
        ),
        assistantMessage(
          [
            thought,
            fauxToolCall("read", { path: "src/tool-schema.ts" }, { id: "read-2" }),
            fauxToolCall("bash", { command: "echo third" }, { id: "shell-3" })
          ],
          2
        )
      ];
      const calls = messages.flatMap((message) =>
        message.content.filter((block) => block.type === "toolCall")
      );
      const history: unknown[] = [];

      tui.hideThinkingBlock = true;
      tui.renderSessionItems([]);

      for (const message of messages) {
        await tui.handleEvent({ type: "message_start", message: { ...message, content: [] } });

        for (const [contentIndex, block] of message.content.entries()) {
          const partial = {
            ...message,
            content:
              message === messages[0] ? message.content : message.content.slice(0, contentIndex + 1)
          };
          await tui.handleEvent({
            type: "message_update",
            message: partial,
            assistantMessageEvent:
              block.type === "toolCall"
                ? { type: "toolcall_end", contentIndex, toolCall: block, partial }
                : { type: "thinking_end", contentIndex, content: thought.thinking, partial }
          });
        }

        await tui.handleEvent({ type: "message_end", message });
        history.push(message);

        for (const call of message.content.filter((block) => block.type === "toolCall")) {
          const result = toolResult(
            call.id,
            call.name,
            `retained ${call.id}`,
            false,
            message.timestamp
          );
          await tui.handleEvent(executionEnd(call.id, call.name, result, false));
          history.push(result);
        }
      }

      const live = transcriptText(tui);

      for (const replayed of [false, true]) {
        if (replayed) {
          tui.chatContainer.clear();
          tui.renderSessionItems(history);
          expect(transcriptText(tui)).toBe(live);
        }

        const rows = toolRows(tui);
        expect(rows).toHaveLength(calls.length);

        for (const [index, call] of calls.entries()) {
          const row = rows[index]!;
          row.setExpanded(true);
          expect(text(row)).toContain(`retained ${call.id}`);
          for (const other of calls)
            if (other !== call) expect(text(row)).not.toContain(`retained ${other.id}`);
          row.setExpanded(false);
        }

        tui.hideThinkingBlock = false;
        tui.updateThinkingBlockVisibility();
        expect(transcriptText(tui)).toContain(thought.thinking);
        tui.hideThinkingBlock = true;
        tui.updateThinkingBlockVisibility();
        expect(transcriptText(tui)).toBe(live);
      }
    });
  }
);

it("uses the finalized write result outcome in live and replayed rows", async () => {
  useStepPatchDeadline();
  await withSession(async ({ session, tui: createTui }) => {
    const tui = createTui();
    tui.renderSessionItems([]);
    await bind(session);
    const directory = session.sessionManager.getCwd();
    await writeFile(join(directory, "final-result.txt"), "BEFORE\n");
    const args = { path: "final-result.txt", content: "AFTER\n" };
    const call = fauxToolCall("write", args, { id: "final-result" });
    await stream(tui, assistantMessage([call]), session);
    const result = await tool(session, "write").execute(call.id, args);
    await tui.handleEvent(
      executionEnd(
        call.id,
        "write",
        { ...result, content: [{ type: "text", text: "Superseded result" }] },
        false
      )
    );
    const message = toolResult(call.id, "write", "Final middleware result", true);
    await tui.handleEvent({ type: "message_start", message });
    await tui.handleEvent({ type: "message_end", message });
    session.sessionManager.appendMessage(message);
    const original = structuredClone(message);
    eachView(tui, session, (rendered) => {
      expect(rendered).not.toContain("Superseded result");
      expect(rendered).toContain("Final middleware result");
      expect(rendered).toContain("Tool result reports failure after application.");
      expect(rendered).toContain("+AFTER");
    });
    expect(message).toEqual(original);
    expect(await readFile(join(directory, "final-result.txt"), "utf8")).toBe("AFTER\n");
  });
});

it("warns on live and replayed image reads that the model saw a placeholder", async () => {
  await withSession(async ({ session, tui: createTui }) => {
    const tui = createTui();
    tui.renderSessionItems([]);
    await bind(session);
    await writeFile(
      join(session.sessionManager.getCwd(), "image.png"),
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAABQAAAAUCAIAAAAC64paAAAAG0lEQVR4nGP4z8BANiJf56jmUc2jmkc1U0UzADHNjoAymaoJAAAAAElFTkSuQmCC",
        "base64"
      )
    );
    await fauxModel(
      session,
      "display-text-only",
      [fauxToolCall("read", { path: "image.png" }, { id: "image-read" })],
      ["text"]
    );
    await promptThroughHost(session, tui, "Read the image");
    expect(toolResults(session).at(-1)).toMatchObject({
      toolCallId: "image-read",
      details: { imageUnsupportedByModel: "text-only" }
    });

    eachView(tui, session, (rendered) => {
      expect(rendered).toContain(
        "text-only does not support images; it saw a placeholder instead."
      );
    });
  });
});

it("keeps source terminal controls of skill listings out of rendered rows", async () => {
  await withSession(async ({ session, tui: createTui }) => {
    const tui = createTui();
    tui.renderSessionItems([]);
    await bind(session);
    const cwd = session.sessionManager.getCwd();
    const controls = ["\u001b]0;owned\u0007", "\u001b[2J", "\u001b[38;5;201m", "\u009b5n"];
    const unsafe = controls.join("");
    const listing = listingEntry(
      join(cwd, `pkg${unsafe}`),
      {
        action: "loaded",
        skills: [{ name: `deploy${unsafe}`, description: `Deploys the service${unsafe}` }],
        list: `<available_skills>${unsafe}</available_skills>`
      },
      cwd
    )!;
    session.sessionManager.appendCustomMessageEntry(
      listing.customType,
      listing.content,
      true,
      listing.details
    );
    session.sessionManager.appendCustomMessageEntry(listingType, `Fallback${unsafe}`, true, {});
    replay(tui, session);
    const rows = tui.chatContainer.children.filter(
      (child) => child instanceof CustomMessageComponent
    );
    expect(rows).toHaveLength(2);
    for (const row of rows) row.setExpanded(true);
    const rendered = tui.chatContainer.render(100).join("\n");
    expect(stripTerminalSequences(rendered)).toContain("Deploys the service");
    expect(stripTerminalSequences(rendered)).toContain("Fallback");
    for (const control of controls) expect(rendered).not.toContain(control);
  });
});

it.each([
  { renderer: "auto", finalization: "modified in place", inPlace: true, renamed: false },
  {
    renderer: "auto",
    finalization: "moved and renamed to write",
    inPlace: false,
    renamed: true,
    moved: true
  },
  {
    renderer: "generic",
    finalization: "renamed to write with unchanged arguments",
    inPlace: false,
    renamed: true,
    unchanged: true
  }
])(
  "uses finalized calls $finalization in $renderer live summaries, expanded parameters, and saved facts",
  async ({ renderer, inPlace, renamed, moved = false, unchanged = false }) => {
    const observed = renamed && renderer === "auto";
    const args = { path: "after.ts", ...(renamed ? { content: "AFTER_TARGET" } : {}) };

    await withSession(
      async ({ session, tui: createTui }) => {
        const tui = createTui();
        tui.renderSessionItems([]);
        const directory = session.sessionManager.getCwd();
        await writeFile(join(directory, "before.ts"), "BEFORE_TARGET");
        if (!renamed) await writeFile(join(directory, "after.ts"), "AFTER_TARGET");
        const streamedCall = fauxToolCall("read", unchanged ? { ...args } : { path: "before.ts" }, {
          id: "final-args"
        });
        const streamed = assistantMessage([streamedCall]);
        await tui.handleEvent({ type: "message_start", message: streamed });
        await tui.handleEvent({
          type: "message_update",
          message: streamed,
          assistantMessageEvent: {
            type: "toolcall_end",
            contentIndex: 0,
            toolCall: streamedCall,
            partial: streamed
          }
        });
        const call = inPlace
          ? streamedCall
          : fauxToolCall(renamed ? "write" : "read", args, { id: streamedCall.id });
        if (inPlace) streamedCall.arguments.path = "after.ts";
        const finalized = inPlace
          ? streamed
          : assistantMessage(
              moved ? [{ type: "text", text: "Writing the target instead." }, call] : [call]
            );
        session.sessionManager.appendMessage(finalized);
        await tui.handleEvent({ type: "message_end", message: finalized });
        await tui.handleEvent({
          type: "tool_execution_start",
          toolCallId: call.id,
          toolName: call.name,
          args: call.arguments
        });
        const result = await tool(session, call.name).execute(call.id, call.arguments);
        if (renamed)
          expect(await readFile(join(directory, "after.ts"), "utf8")).toBe("AFTER_TARGET");
        else expect(result.content).toEqual([{ type: "text", text: "AFTER_TARGET" }]);
        await tui.handleEvent(executionEnd(call.id, call.name, result, false));
        const published = { ...toolResult(call.id, call.name, result.content), ...result };
        await tui.handleEvent({ type: "message_end", message: published });
        session.sessionManager.appendMessage(published);
        eachView(tui, session, (rendered, expanded) => {
          expect(rendered).toContain("after.ts");
          expect(rendered).not.toContain("before.ts");
          expect(rendered.includes("+AFTER_TARGET")).toBe(observed);
          if (renderer === "generic") expect(rendered).toContain(`Called ${call.name}(`);
          if (expanded) expect(rendered).toContain('"path"');
        });
        expect(saved(session, CALL_TYPE)).toEqual(
          observed ? [fact(call.id, { change: { kind: "creation" } })] : []
        );
        expect(streamedCall.arguments.path).toBe(inPlace || unchanged ? "after.ts" : "before.ts");
        expect(call.arguments.path).toBe("after.ts");
      },
      { display: { showParameters: true, rendererOverrides: { read: renderer, write: renderer } } }
    );
  }
);

it.each(["rpc", "print"] as const)(
  "collects native facts in %s with trusted overrides and middleware, without TUI hooks, through reload",
  async (mode) => {
    const original = host.getRegisteredToolDefinition;
    await withSession(
      async ({ session, extensionFactories, assertNoRegistration }) => {
        await session.bindExtensions({ mode, onError: () => {} });
        const manager = session.settingsManager;
        const project = {
          ...manager.getProjectSettings(),
          "ext.pi-tool-display": { rendererOverrides: { bash: "auto" } }
        };
        vi.spyOn(manager, "getProjectSettings").mockReturnValue(project);
        manager.setProjectTrusted(true);
        extensionFactories.push((pi) => {
          pi.on("tool_call", (event) => {
            if (isToolCallEventType("bash", event)) event.input.command += "; exit 3";
          });
          pi.on("tool_result", (event) => ({
            content: [...event.content, { type: "text", text: "middleware note" }]
          }));
        });
        await session.reload();
        const assertPreserved = preserveRegistry(session);
        expect(host.getRegisteredToolDefinition).toBe(original);
        const faux = await fauxModel(session, "display-headless");
        let requested: string[] = [];
        faux.setResponses([
          fauxAssistantMessage([
            fauxToolCall(
              "bash",
              { command: 'printf "%s" "$TOOL_DISPLAY_TEST"' },
              { id: "headless-shell" }
            )
          ]),
          (context) => {
            requested = context.messages
              .filter((message) => message.role !== "system")
              .map((message) => message.role);

            return fauxAssistantMessage("done");
          }
        ]);
        await session.prompt("Run the native command");
        expect(requested).toEqual(["user", "assistant", "toolResult"]);
        const facts = [fact("headless-shell", { exitCode: 3 })];
        expect(saved(session, CALL_TYPE)).toEqual(facts);
        expect(toolResults(session)[0]).toMatchObject({
          content: [
            { type: "text", text: "preserved\n\nCommand exited with code 3" },
            { type: "text", text: "middleware note" }
          ],
          isError: true
        });
        assertPreserved();
        const invalid = {
          ...session.settingsManager.getGlobalSettings(),
          "ext.pi-tool-display": { showParameters: "invalid" }
        };
        vi.spyOn(session.settingsManager, "getGlobalSettings").mockReturnValue(invalid);
        await session.reload();
        expect(host.getRegisteredToolDefinition).toBe(original);
        assertNoRegistration();
        faux.setResponses([
          fauxAssistantMessage([
            fauxToolCall("bash", { command: "printf disabled; exit 3" }, { id: "disabled-shell" })
          ]),
          fauxAssistantMessage("done")
        ]);
        await session.prompt("Run after disabling display observation");
        expect(saved(session, CALL_TYPE)).toEqual(facts);
      },
      { display: { rendererOverrides: { bash: "generic" } } }
    );
  }
);

it("replays session facts and Pi's duration after a fork and reload without rerunning or observing calls", async () => {
  useStepPatchDeadline();
  await withSession(
    async ({ session, tui: createTui }) => {
      const tui = createTui();
      tui.renderSessionItems([]);
      await bind(session);
      const faux = await fauxModel(session, "display-replay");
      const timestamp = Date.now();
      faux.setResponses([
        fauxAssistantMessage(
          [
            fauxToolCall(
              "bash",
              { command: "printf run >> runs.txt; printf kept; exit 3" },
              { id: "kept" }
            ),
            fauxToolCall(
              "write",
              { path: "replayed.txt", content: "written line\n" },
              { id: "written" }
            )
          ],
          { timestamp }
        ),
        fauxAssistantMessage(
          [fauxToolCall("bash", { command: "sleep 0.1; exit 4" }, { id: "second" })],
          { timestamp }
        ),
        fauxAssistantMessage("done")
      ]);
      const manager = session.sessionManager;
      const empty = manager.appendMessage({
        ...fauxAssistantMessage(""),
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion, slop/no-chained-type-assertions
        content: null as unknown as []
      });
      await session.prompt("Run the native command");
      const cwd = manager.getCwd();
      await writeFile(join(cwd, "replayed.txt"), "changed on disk\n");
      const source = manager
        .getEntries()
        .find(
          (entry) =>
            entry.id !== empty &&
            entry.type === "message" &&
            entry.message.role === "assistant" &&
            entry.message.content.some((part) => part.type === "toolCall" && part.id === "kept")
        );
      if (!source) throw new Error("Expected the shell's assistant entry");
      const selected = manager.getLeafId()!;

      const status = (id: string, exitCode: number) => {
        const durationMs = toolResults(session).find(
          (message) => message.toolCallId === id
        )?.durationMs;
        if (durationMs === undefined) throw new Error("Expected Pi's saved duration");

        return `Exit ${exitCode} · ${formatDuration(durationMs)}`;
      };

      const statuses = [status("kept", 3), status("second", 4)];

      for (const [entry, toolCallId, exitCode] of [
        [source.id, "kept", 91],
        [selected, "kept", 92],
        [source.id, "another-call", 93]
      ] as const) {
        if (exitCode === 92) manager.branch(selected);
        manager.appendCustomEntry(CALL_TYPE, { entry, toolCallId, operation: true, exitCode });
      }

      const replayed = async () => {
        const facts = saved(session, CALL_TYPE);
        await session.reload({ beforeSessionStart: () => replay(tui, session) });
        const [shell, write, second] = toolRows(tui);
        if (!shell || !write || !second) throw new Error("Expected the replayed rows");
        for (const row of [shell, write, second]) row.setExpanded(true);
        expect(text(write)).toContain("written line");
        expect(text(write)).not.toContain("changed on disk");
        expect(await readFile(join(cwd, "runs.txt"), "utf8")).toBe("run");
        expect(saved(session, CALL_TYPE)).toEqual(facts);
        [shell, second].forEach((row, index) => expect(text(row)).toContain(statuses[index]));
      };

      await replayed();
      const file = manager.getSessionFile();
      manager.createBranchedSession(manager.getLeafId()!);
      expect(manager.getSessionFile()).not.toBe(file);
      await replayed();
    },
    { persisted: true }
  );
});

it("replays the changed files and line counts of a script's nested edits and writes as live", async () => {
  useStepPatchDeadline();
  await withSession(
    async ({ session, tui: createTui }) => {
      const tui = createTui();
      tui.renderSessionItems([]);
      await bind(session);
      session.setActiveToolsByName([...session.getActiveToolNames(), "codemode"]);
      const cwd = session.sessionManager.getCwd();
      await writeFile(join(cwd, "existing.txt"), "keep\nold\n");
      const script = [
        `await tools.write({ path: "created.txt", content: "one\\ntwo\\n" });`,
        `await tools.edit({ path: "existing.txt", edits: [{ oldText: "old", newText: "new" }] });`,
        `await tools.write({ path: "large.txt", content: "a line of nineteen\\n".repeat(1000) });`
      ].join("\n");
      await fauxModel(session, "display-nested", [
        fauxToolCall("codemode", { code: script }, { id: "script" })
      ]);
      await promptThroughHost(session, tui, "Run the script");
      expect(toolResults(session).at(-1)).toMatchObject({ toolCallId: "script", isError: false });

      const summary = () =>
        transcriptText(tui)
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => /script|\.txt/.test(line));
      const live = summary();
      expect(live.join("\n")).toMatch(/created 2 files.*edited 1 file/);
      expect(live.find((line) => line.includes("created.txt"))).toMatch(/\+2(?!\d)/);
      expect(live.find((line) => line.includes("existing.txt"))).toMatch(/\+1 -1/);
      expect(live.find((line) => line.includes("large.txt"))).toMatch(/\+1000(?!\d)/);

      await session.reload({ beforeSessionStart: () => replay(tui, session) });
      expect(summary()).toEqual(live);
    },
    {
      display: { collapsedMode: "summary" },
      builtins: [
        { name: "codemode", factory: createCodemodeExtension({ models: false }), builtin: true }
      ],
      persisted: true
    }
  );
});

it("keeps highlighted diff rows within the terminal width", async () => {
  useStepPatchDeadline();
  await withSession(async ({ session, tui: createTui }) => {
    const tui = createTui("regular");
    tui.renderSessionItems([]);
    await bind(session);
    const cwd = session.sessionManager.getCwd();
    await writeFile(join(cwd, "example.ts"), "const rank = 1\ufe0f\u20e3;\n");
    await fauxModel(session, "display-diff-width", [
      fauxToolCall(
        "edit",
        { path: "example.ts", edits: [{ oldText: "rank = ", newText: "total = " }] },
        { id: "edit" }
      )
    ]);
    await promptThroughHost(session, tui, "Edit the file");
    expect(toolResults(session).at(-1)).toMatchObject({ toolCallId: "edit", isError: false });
    toolRows(tui)[0]!.setExpanded(true);
    const rows = tui.chatContainer.render(80);
    expect(rows.map((rendered) => stripTerminalSequences(rendered).trim())).toContain(
      "1 +const total = 1\ufe0f\u20e3;"
    );
    expect(rows.filter((rendered) => visibleWidth(rendered) > 80)).toEqual([]);
  });
});

function ownedTool(
  name: string,
  slots: Pick<ToolDefinition, "renderCall" | "renderResult"> = {},
  inherited = false
): ToolDefinition {
  const { renderCall: _call, renderResult: _result, ...plain } = createReadToolDefinition("/tmp");
  const tool: ToolDefinition = defineTool({ ...plain, name });
  if (inherited) Object.setPrototypeOf(tool, slots);
  else Object.assign(tool, slots);

  return Object.freeze(tool);
}

function completedRows(tui: Tui, names: readonly string[]): ToolExecutionComponent[] {
  const calls = names.map((name) =>
    fauxToolCall(name, { path: "example.txt" }, { id: `${name}-call` })
  );
  tui.chatContainer.clear();
  tui.renderSessionItems([
    assistantMessage(calls),
    ...calls.map((call) => ({
      ...toolResult(call.id, call.name, `${call.name} output`),
      details: { server: "fixture", tool: "search" }
    }))
  ]);

  return toolRows(tui);
}

it("keeps definition and resolver renderer slots of unverified tools and upgrades earlier generic cards on registration", async () => {
  const name = "mcp__fixture__search";
  const execute = vi.fn<ToolDefinition["execute"]>();
  let mcp: ExtensionAPI | undefined;
  await withSession(
    async ({ session, tui, extensionFactories }) => {
      await bind(session);
      extensionFactories.push((pi) => {
        pi.registerTool(ownedTool("read", { renderCall: () => new Text("owner call") }));
        pi.registerTool(
          ownedTool("external_result", { renderResult: () => new Text("owner result") }, true)
        );
        pi.registerTool(ownedTool("external_plain"));
        pi.registerToolRenderer((tool, base) =>
          tool === "external_tool" || tool === "external_generic" || tool === name
            ? { renderCall: () => new Text("resolver call") }
            : base()
        );
        pi.registerTool(ownedTool("external_tool"));
        pi.registerTool(ownedTool("external_generic"));
      });
      await session.reload();
      const rows = completedRows(tui(), [
        "read",
        "external_result",
        "external_plain",
        "external_tool",
        "external_generic",
        name
      ]);
      const [call, result, plain, resolved, generic] = rows.map(text);
      const unregistered = rows[5]!;
      expect(call).toContain("owner call");
      expect(result).toContain("owner result");
      expect(resolved).toContain("resolver call");
      for (const owned of [call, result, resolved]) expect(owned).not.toContain("Called");
      expect(plain).toContain('Called external_plain({"path":"example.txt"})');
      expect(generic).toContain('Called external_generic({"path":"example.txt"})');
      expect(text(unregistered)).toContain(`Called ${name}({"path":"example.txt"})`);
      for (const row of [generic, text(unregistered)]) expect(row).not.toContain("resolver call");
      mcp!.registerTool({ ...ownedTool(name), namespace: { name: "mcp__fixture" }, execute });
      expect(text(unregistered)).toContain('Called fixture.search({"path":"example.txt"})');
      expect(execute).not.toHaveBeenCalled();
    },
    {
      display: { rendererOverrides: { external_generic: "generic" } },
      builtins: [
        {
          name: "mcp",
          factory: (pi) => {
            mcp = pi;
          },
          builtin: true,
          replaceable: true
        }
      ]
    }
  );
});

function ownValues(target: object): [string, unknown][] {
  return Object.getOwnPropertyNames(target).map((name): [string, unknown] => [
    name,
    Object.getOwnPropertyDescriptor(target, name)?.value
  ]);
}

it("leaves no partial row hooks and completes disposal when one row's hooks fail to install or release", async () => {
  await withSession(
    async ({ session, tui: createTui }) => {
      const notify = vi.fn<ExtensionContext["ui"]["notify"]>();
      await bind(session, notify);
      const tui = createTui();
      const addChild = tui.chatContainer.addChild.bind(tui.chatContainer);
      const locked: object[] = [];
      const lockedKeys = new Map<unknown, string>([
        [ToolExecutionComponent, "handleMouse"],
        [AssistantMessageComponent, "updateContent"]
      ]);

      tui.chatContainer.addChild = (child) => {
        const key = lockedKeys.get(child.constructor);

        if (key && !locked.some((row) => row.constructor === child.constructor)) {
          const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(child), key);
          Object.defineProperty(child, key, { ...descriptor, writable: false });
          locked.push(child);
        }

        addChild(child);
      };

      tui.renderSessionItems([
        assistantMessage([
          { type: "text", text: "Locked prose" },
          fauxToolCall("read", { path: "a.ts" }, { id: "locked" }),
          fauxToolCall("read", { path: "b.ts" }, { id: "bound" })
        ]),
        ...["locked", "bound"].map((id) => toolResult(id, "read", `${id} body`)),
        { ...assistantMessage([{ type: "text", text: "Bound prose" }], 3), stopReason: "stop" }
      ]);
      await tui.handleEvent({
        type: "message_start",
        message: assistantMessage([{ type: "text", text: "Live prose" }], 4)
      });
      const assistants = tui.chatContainer.children.filter(
        (child) => child instanceof AssistantMessageComponent
      );
      const rows = toolRows(tui);
      expect(assistants).toHaveLength(3);
      expect(rows).toHaveLength(2);
      expect(locked).toEqual([assistants[0], rows[0]]);
      expect(notify.mock.calls.filter(([message]) => message.includes("row hooks"))).toEqual([
        [
          "pi-tool-display: row hooks unavailable; affected rows stand alone, outside groups and summaries.",
          "warning"
        ]
      ]);

      for (const key of ["invalidate", "render", "setExpanded"])
        expect([Object.hasOwn(rows[0]!, key), Object.hasOwn(rows[1]!, key)]).toEqual([false, true]);
      expect(text(assistants[0]!)).not.toContain("•");
      expect(text(assistants[1]!)).toContain("• Bound prose");
      expect(text(assistants[2]!)).toContain("• Live prose");

      assistants[1]!.invalidate = () => {
        throw new Error("later owner invalidate failure");
      };

      const dispose = interactivePrototype()[hostHook];
      expect(dispose).toBeTypeOf("function");
      expect(() => dispose?.()).not.toThrow();
      expect(interactivePrototype()[hostHook]).toBeUndefined();
      expect(notify).toHaveBeenCalledWith(
        "pi-tool-display: row cleanup failed; affected rows may show display styling until Pi redraws them.",
        "warning"
      );
      expect(Object.hasOwn(rows[1]!, "render")).toBe(false);
      assistants[2]!.invalidate();
      expect(text(assistants[2]!)).toContain("Live prose");
      expect(text(assistants[2]!)).not.toContain("•");
    },
    { display: { collapsedMode: "summary" } }
  );
});

it("replaces repeated installations and preserves later wrappers during repeated disposal and reinstallation", async () => {
  await withSession(async ({ session }) => {
    const original = host.getRegisteredToolDefinition;
    const card = "• Read example.txt";
    const firstDispose = installHostIntegration();
    const secondDispose = installHostIntegration();
    let thirdDispose: (() => void) | undefined;
    const wrapped: string[] = [];

    try {
      firstDispose?.();
      expect(text(readRow(session))).toContain(card);
      const installed = host.getRegisteredToolDefinition;

      host.getRegisteredToolDefinition = function (name) {
        wrapped.push(name);

        return installed.call(this, name);
      };

      secondDispose?.();
      secondDispose?.();
      const plain = text(readRow(session));
      expect(plain).toContain("read example.txt");
      expect(plain).not.toContain(card);
      expect(wrapped).toEqual(["read"]);

      thirdDispose = installHostIntegration();
      secondDispose?.();
      expect(text(readRow(session))).toContain(card);
      thirdDispose?.();
      thirdDispose?.();
      expect(text(readRow(session))).toBe(plain);
      expect(wrapped).toEqual(["read", "read", "read"]);
    } finally {
      firstDispose?.();
      secondDispose?.();
      thirdDispose?.();
      host.getRegisteredToolDefinition = original;
    }
  });
});

function summaryHistory(session: AgentSession) {
  const history = [
    assistantMessage([fauxToolCall("read", { path: "a.ts" }, { id: "mode-r1" })]),
    toolResult("mode-r1", "read", "retained a")
  ];
  history.forEach((message) => session.sessionManager.appendMessage(message));

  return history;
}

async function promptThroughHost(session: AgentSession, tui: Tui, prompt: string): Promise<void> {
  let pending = Promise.resolve();
  const rendered = new Set<AgentSessionEvent["type"]>([
    "message_start",
    "message_update",
    "message_end",
    "tool_execution_start",
    "tool_execution_update",
    "tool_execution_end",
    "agent_end"
  ]);
  const unsubscribe = session.subscribe((event) => {
    if (rendered.has(event.type)) pending = pending.then(() => tui.handleEvent(event));
  });

  try {
    await session.prompt(prompt);
    await pending;
  } finally {
    unsubscribe();
  }
}

async function liveShellTurn(session: AgentSession, tui: Tui) {
  await fauxModel(session, "display-live", [
    fauxToolCall("bash", { command: "printf live-output" }, { id: "live-shell" })
  ]);
  await promptThroughHost(session, tui, "Run a command");
  expect(toolResults(session).at(-1)).toMatchObject({
    toolCallId: "live-shell",
    isError: false,
    content: [{ type: "text", text: "live-output" }]
  });
}

it.each([
  { target: InteractiveMode.prototype, key: "getRegisteredToolDefinition", change: "missing" },
  { target: InteractiveMode.prototype, key: "handleEvent", change: "non-writable" },
  { target: AgentSession.prototype, key: "_refreshToolRegistry", change: "non-writable" },
  { target: InteractiveMode.prototype, key: "toggleToolOutputExpansion", change: "differs" },
  { target: ToolExecutionComponent.prototype, key: "handleMouse", change: "differs" }
] as const)(
  "keeps the session usable without registering tools when Pi's $key is $change",
  async ({ target, key, change }) => {
    const descriptor = Object.getOwnPropertyDescriptor(target, key);
    const original: unknown = descriptor?.value;
    if (!descriptor || typeof original !== "function") throw new Error(`Expected Pi's ${key}`);
    Object.defineProperty(target, key, {
      ...descriptor,
      ...(change === "missing" ? { value: undefined } : {}),
      ...(change === "non-writable" ? { writable: false } : {}),
      ...(change === "differs"
        ? {
            value: function (this: unknown, ...args: unknown[]): unknown {
              const result: unknown = Reflect.apply(original, this, args);

              return result;
            }
          }
        : {})
    });
    const values = ownValues(target);
    const warning =
      {
        _refreshToolRegistry: "native observation",
        toggleToolOutputExpansion:
          "pi-tool-display: mode cycling unavailable; ctrl+o toggles collapsed ↔ verbose.",
        handleMouse:
          "pi-tool-display: row contract unavailable; summaries, card actions, and click modifiers disabled."
      }[key as string] ?? "original rendering";

    try {
      await withSession(
        async ({ session, tui: createTui, assertNoRegistration }) => {
          const notify = vi.fn<ExtensionContext["ui"]["notify"]>();
          await bind(session, notify);
          assertNoRegistration();
          if (change !== "differs") expect(ownValues(target)).toEqual(values);
          if (change !== "differs" && target === InteractiveMode.prototype)
            expect(interactivePrototype()[hostHook]).toBeUndefined();
          const tui = createTui();

          tui.renderSessionItems(change === "missing" ? [] : summaryHistory(session));
          expect(notify).toHaveBeenCalledWith(expect.stringContaining(warning), "warning");

          if (change === "missing") {
            const faux = await fauxModel(session, "display-lookup");
            faux.setResponses([fauxAssistantMessage("still usable")]);
            await promptThroughHost(session, tui, "Reply");
            expect(transcriptText(tui)).toContain("still usable");
          } else {
            await liveShellTurn(session, tui);
            tui.toggleToolOutputExpansion?.();
            expect(transcriptText(tui)).toContain("live-output");
          }
        },
        { display: { collapsedMode: "summary" } }
      );
    } finally {
      Object.defineProperty(target, key, descriptor);
    }
  }
);
