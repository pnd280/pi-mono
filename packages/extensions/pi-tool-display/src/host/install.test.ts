import * as fs from "node:fs/promises";
import { join } from "node:path";

import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  type AssistantMessage,
  type Message,
  type ToolResultMessage
} from "@earendil-works/pi-ai";
import {
  AgentSessionRuntime,
  createBashToolDefinition,
  createEditToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
  CustomMessageComponent,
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
  type ExtensionContext
} from "@earendil-works/pi-coding-agent";
import {
  type Container,
  stripTerminalSequences,
  Text,
  TuiAltScreen,
  type TUI,
  visibleWidth
} from "@earendil-works/pi-tui";
import { headlessTerminal } from "@pi-mono/libs/validation/interactive-host";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { createSdkSession, createSdkWorkspace } from "@pi-mono/libs/validation/sdk-session";
import { listingSchema, listingType } from "pi-nested-instructions/messages";
import { afterEach, expect, it, onTestFinished, vi } from "vite-plus/test";

import { useStepPatchDeadline } from "../../validation/bounded-diff/index.ts";
import type { DisplayCall } from "../contracts.ts";
import toolDisplay from "../index.ts";
import type { ObservationSink } from "../observation/native.ts";
import { assistantMessage } from "../test-fixture.ts";
import { CALL_TYPE } from "../transcript/metadata.ts";
import { DisplaySession } from "../transcript/session.ts";
import { record } from "../values.ts";
import { DisplayCollector } from "./collection.ts";
import {
  hostHook,
  interactivePrototype,
  type Host,
  type RenderDefinition
} from "./compatibility.ts";

vi.mock("node:fs/promises", { spy: true });

afterEach(() => {
  vi.restoreAllMocks();
});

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
    renderSessionEntries(entries: ReturnType<SessionManager["buildContextEntries"]>): void;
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
  isError = false
) {
  return {
    role: "toolResult" as const,
    toolCallId,
    toolName,
    content: typeof content === "string" ? [{ type: "text" as const, text: content }] : content,
    isError,
    timestamp: 2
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
  turn?: ReturnType<typeof fauxToolCall>[]
) {
  const faux = fauxProvider({ provider, models: [{ id: "offline" }] });
  session.modelRuntime.registerNativeProvider(faux.provider);
  await session.modelRuntime.refresh({ allowNetwork: false });
  await session.setModel(faux.getModel());
  if (turn) faux.setResponses([fauxAssistantMessage(turn), fauxAssistantMessage("done")]);

  return faux;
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

const SHELL_MARKER = "TOOL_DISPLAY_SHELL";

async function withSession(
  run: (fixture: {
    session: AgentSession;
    agentDir: string;
    extensionFactories: ((pi: ExtensionAPI) => void)[];
    assertNoRegistration: () => void;
    tui: (mode?: TUI["mode"]) => Tui;
  }) => Promise<void>,
  {
    display,
    baseToolsOverride,
    persisted = false,
    project
  }: {
    display?: unknown;
    baseToolsOverride?: ConstructorParameters<typeof AgentSession>[0]["baseToolsOverride"];
    persisted?: boolean;
    project?: unknown;
  } = {}
): Promise<void> {
  const workspace = await createSdkWorkspace("pi-tool-display-");
  const { directory, cwd, agentDir } = workspace;
  const registrations: ReturnType<typeof vi.spyOn>[] = [];
  const extensionFactories = [
    (pi: ExtensionAPI) => {
      registrations.push(vi.spyOn(pi, "registerTool"), vi.spyOn(pi, "setActiveTools"));
      toolDisplay(pi);
    }
  ];
  const shellPath = join(directory, "configured-shell");
  if (process.platform !== "win32")
    await fs.writeFile(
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

  if (project !== undefined) {
    await fs.mkdir(join(cwd, ".pi"));
    await fs.writeFile(join(agentDir, "settings.json"), JSON.stringify(settings));
    await fs.writeFile(
      join(cwd, ".pi", "settings.json"),
      JSON.stringify({ "ext.pi-tool-display": project })
    );
  }

  const created = await createSdkSession(workspace, {
    extensions: [
      (pi) => {
        for (const factory of extensionFactories) factory(pi);
      }
    ],
    settings:
      project === undefined
        ? settings
        : SettingsManager.create(cwd, agentDir, { projectTrusted: false }),
    sessionManager: persisted
      ? SessionManager.create(cwd, join(directory, "sessions"))
      : SessionManager.inMemory(cwd),
    tools: "default"
  });
  const { settingsManager, resourceLoader, modelRuntime } = created.session;
  const session = baseToolsOverride
    ? new AgentSession({
        agent: created.session.agent,
        sessionManager: created.session.sessionManager,
        settingsManager,
        resourceLoader,
        modelRuntime,
        cwd,
        baseToolsOverride
      })
    : created.session;
  const hosts: Tui[] = [];
  onTestFinished(async () => {
    for (const created of hosts) created.footerDataProvider.dispose();

    if (session !== created.session) {
      await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
      session.dispose();
    }
  });
  const runtime = new AgentSessionRuntime(
    session,
    { cwd, agentDir, modelRuntime, settingsManager, resourceLoader, diagnostics: [] },
    () => Promise.reject(new Error("The test host does not replace its session."))
  );
  initTheme("dark", false);
  await run({
    session,
    agentDir,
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
}

it("applies only valid trusted settings, and an invalid global or trusted section disables rendering and observation", async () => {
  await withSession(
    async ({ session, agentDir, tui: createTui }) => {
      const tui = createTui();
      const notify = vi.fn<ExtensionContext["ui"]["notify"]>();
      const cwd = session.sessionManager.getCwd();
      const globalPath = join(agentDir, "settings.json");
      const projectPath = join(cwd, ".pi", "settings.json");
      const history = [
        assistantMessage([fauxToolCall("read", { path: "example.txt" }, { id: "trusted-read" })]),
        toolResult("trusted-read", "read", "retained file content")
      ];

      const displayed = () => {
        tui.chatContainer.clear();
        tui.renderSessionItems(history);

        return text(toolRows(tui)[0]!).includes("• Read example.txt");
      };

      const faux = await fauxModel(session, "display-settings");

      const shell = async (id: string) => {
        faux.setResponses([
          fauxAssistantMessage([fauxToolCall("bash", { command: "exit 3" }, { id })]),
          fauxAssistantMessage("done")
        ]);
        await session.prompt("Run the command");
      };

      tui.renderSessionItems([]);
      await bind(session, notify);
      expect(displayed()).toBe(true);
      await shell("untrusted");
      expect(saved(session, CALL_TYPE)).toEqual([fact("untrusted", { exitCode: 3 })]);
      expect(notify).not.toHaveBeenCalled();

      session.settingsManager.setProjectTrusted(true);
      await session.reload();
      expect(displayed()).toBe(false);
      expect(notify).toHaveBeenCalledWith(
        expect.stringContaining(`${projectPath}: invalid ext.pi-tool-display.showParameters`),
        "warning"
      );
      await shell("trusted-invalid");

      const protoKey = (section: unknown) =>
        JSON.stringify(section).replace('"PROTO_KEY"', '"__proto__"');
      const global: unknown = JSON.parse(await fs.readFile(globalPath, "utf8"));
      await fs.writeFile(
        globalPath,
        protoKey({
          ...record(global),
          "ext.pi-tool-display": { rendererOverrides: { PROTO_KEY: false } }
        })
      );
      await fs.writeFile(
        projectPath,
        protoKey({ "ext.pi-tool-display": { rendererOverrides: { PROTO_KEY: "auto" } } })
      );
      notify.mockClear();
      await session.reload();
      expect(displayed()).toBe(false);
      expect(notify).toHaveBeenCalledWith(
        expect.stringContaining(
          `${globalPath}: invalid ext.pi-tool-display.rendererOverrides.__proto__`
        ),
        "warning"
      );
      await shell("global-invalid");
      expect(saved(session, CALL_TYPE)).toEqual([fact("untrusted", { exitCode: 3 })]);
    },
    { project: { showParameters: "invalid" } }
  );
});

it("leaves an SDK write lookalike with a builtin source label to its own execution", async () => {
  const execute = vi.fn(async () => ({
    content: [{ type: "text" as const, text: "SDK write" }],
    details: undefined
  }));
  const base = createWriteToolDefinition("/unused");
  await withSession(
    async ({ session }) => {
      expect(session.getAllTools().find(({ name }) => name === "write")?.sourceInfo.source).toBe(
        "builtin"
      );
      await bind(session);
      await fauxModel(session, "display-lookalike", [
        fauxToolCall("write", { path: "target.txt", content: "native" }, { id: "lookalike" })
      ]);
      await session.prompt("Write the file");
      expect(toolResults(session)[0]).toMatchObject({
        toolCallId: "lookalike",
        content: [{ type: "text", text: "SDK write" }]
      });
      expect(execute).toHaveBeenCalledOnce();
      await expect(fs.access(join(session.sessionManager.getCwd(), "target.txt"))).rejects.toThrow(
        "ENOENT"
      );
      expect(saved(session, CALL_TYPE)).toEqual([]);
    },
    {
      baseToolsOverride: {
        write: {
          name: "write",
          label: base.label,
          description: base.description,
          parameters: base.parameters,
          execute
        }
      }
    }
  );
});

it("collects only selected native facts in print mode with trusted settings and middleware, outside model context", async () => {
  const original = host.getRegisteredToolDefinition;
  await withSession(
    async ({ session, extensionFactories, assertNoRegistration }) => {
      await session.bindExtensions({ mode: "print", onError: () => {} });
      session.settingsManager.setProjectTrusted(true);
      extensionFactories.push((pi) => {
        pi.on("tool_call", (event) => {
          if (isToolCallEventType("bash", event)) event.input.command += "; exit 3";
        });
        pi.on("tool_result", (event) => ({
          content: [...event.content, { type: "text", text: "middleware note" }]
        }));
      });
      await session.reload();
      expect(host.getRegisteredToolDefinition).toBe(original);
      const cwd = session.sessionManager.getCwd();
      const native: Record<string, { parameters: unknown }> = {
        read: createReadToolDefinition(cwd),
        bash: createBashToolDefinition(cwd),
        edit: createEditToolDefinition(cwd),
        write: createWriteToolDefinition(cwd)
      };
      const active = session.getActiveToolNames();
      const writeArgs = { path: "generic.txt", content: "unchanged execution" };
      const faux = await fauxModel(session, "display-print");
      let requested: Message[] = [];
      faux.setResponses([
        fauxAssistantMessage([
          fauxToolCall("bash", { command: 'printf "%s" "$TOOL_DISPLAY_TEST"' }, { id: "shell" }),
          fauxToolCall("write", writeArgs, { id: "generic-write" })
        ]),
        (context) => {
          requested = structuredClone(context.messages);

          return fauxAssistantMessage("done");
        }
      ]);
      await session.prompt("Run the native calls");
      const tools = requested.flatMap((message) =>
        message.role === "system" ? (message.toolsAdded ?? []) : []
      );
      expect(tools.map(({ name, parameters }) => [name, parameters])).toEqual(
        active.map((name) => [name, native[name]?.parameters])
      );
      const conversation = requested.filter(({ role }) => role !== "system");
      expect(conversation.map(({ role }) => role)).toEqual([
        "user",
        "assistant",
        "toolResult",
        "toolResult"
      ]);
      expect(JSON.stringify(conversation)).not.toContain(CALL_TYPE);
      expect(toolResults(session)).toMatchObject([
        {
          toolCallId: "shell",
          isError: true,
          content: [
            { type: "text", text: "preserved\n\nCommand exited with code 3" },
            { type: "text", text: "middleware note" }
          ]
        },
        { toolCallId: "generic-write", isError: false }
      ]);
      expect(await fs.readFile(join(cwd, writeArgs.path), "utf8")).toBe(writeArgs.content);
      expect(saved(session, CALL_TYPE)).toEqual([fact("shell", { exitCode: 3 })]);
      assertNoRegistration();
    },
    {
      display: { rendererOverrides: { bash: "generic", write: "generic" } },
      project: { rendererOverrides: { bash: "auto" } }
    }
  );
});

it("preserves native construction settings when settings change before TUI binding", async () => {
  await withSession(async ({ session, tui: createTui }) => {
    const args = { command: `printf "%s|%s" "$TOOL_DISPLAY_TEST" "$${SHELL_MARKER}"; exit 3` };
    const output = `preserved|${process.platform === "win32" ? "" : "configured"}`;
    session.settingsManager.setShellCommandPrefix("export TOOL_DISPLAY_TEST=changed");
    const tui = createTui();
    tui.renderSessionItems([]);
    await bind(session);
    await stream(tui, assistantMessage([fauxToolCall("bash", args, { id: "settings" })]), session);
    const result = await tool(session, "bash").execute("settings", args);
    expect(result.content).toEqual([
      { type: "text", text: `${output}\n\nCommand exited with code 3` }
    ]);
    await tui.handleEvent(executionEnd("settings", "bash", result, true));
    await tui.handleEvent({
      type: "message_end",
      message: toolResult("settings", "bash", result.content, true)
    });
    expect(saved(session, CALL_TYPE)).toEqual([fact("settings", { exitCode: 3 })]);
  });
});

it("keeps a replaced session's observation and late events out of a replacement call with the same ID", async () => {
  await withSession(async ({ session, tui: createTui }) => {
    const tui = createTui();
    const listeners: ((event: AgentSessionEvent) => void)[] = [];
    const subscribe = session.subscribe.bind(session);
    vi.spyOn(session, "subscribe").mockImplementation((listener) => {
      listeners.push(listener);

      return subscribe(listener);
    });
    tui.renderSessionItems([]);
    await bind(session);
    // oxlint-disable-next-line typescript/unbound-method
    const begin = DisplaySession.prototype.beginObservation;
    const observations: { sink: ObservationSink; call: DisplayCall }[] = [];
    vi.spyOn(DisplaySession.prototype, "beginObservation").mockImplementation(function (
      this: DisplaySession,
      id,
      adapter
    ) {
      const sink = begin.call(this, id, adapter);
      const call = this.coordinator.byId(id);
      if (sink && call) observations.push({ sink, call });

      return sink;
    });
    // oxlint-disable-next-line typescript/unbound-method
    const listen = DisplayCollector.prototype.event;
    const collectors = new Set<DisplayCollector>();
    vi.spyOn(DisplayCollector.prototype, "event").mockImplementation(function (
      this: DisplayCollector,
      event
    ) {
      collectors.add(this);
      listen.call(this, event);
    });

    const stage = (command: string) =>
      stream(tui, assistantMessage([fauxToolCall("bash", { command }, { id: "same" })]), session);
    const run = (command: string) => tool(session, "bash").execute("same", { command });

    await stage("printf outgoing; exit 3");
    const outgoing = await run("printf outgoing; exit 3");
    const [previous] = collectors;
    const [previousListener] = listeners;
    const [retained] = observations;

    if (!previous || !previousListener || !retained) {
      throw new Error("Expected the outgoing collector, listener, and observation");
    }

    session.sessionManager.newSession();
    tui.chatContainer.clear();
    tui.renderSessionItems([]);
    await tui.handleEvent({
      type: "message_end",
      message: toolResult("same", "bash", outgoing.content, true)
    });
    expect(saved(session, CALL_TYPE)).toEqual([]);
    expect(toolRows(tui)).toEqual([]);

    await stage("printf incoming; exit 4");
    const current = [...collectors].at(-1)!;
    expect(current).not.toBe(previous);
    const replacement = current.display.coordinator.byId("same");
    if (!replacement) throw new Error("Expected the pending replacement call");
    const disposedBefore = { ...retained.call };
    const replacementBefore = { ...replacement };
    const rowBefore = text(toolRows(tui)[0]!);
    previousListener({
      type: "message_end",
      message: toolResult("same", "bash", "stale completion\n\nCommand exited with code 7", true)
    });
    retained.sink.started();
    retained.sink.preview({ text: "stale preview" });
    retained.sink.fact({ kind: "operation", outcome: "failure", exitCode: 7 });
    expect({ ...retained.call }).toEqual(disposedBefore);
    expect(current.display.coordinator.byId("same")).toBe(replacement);
    expect({ ...replacement }).toEqual(replacementBefore);
    expect(text(toolRows(tui)[0]!)).toBe(rowBefore);
    expect(saved(session, CALL_TYPE)).toEqual([]);

    const incoming = await run("printf incoming; exit 4");
    await tui.handleEvent(executionEnd("same", "bash", incoming, true));
    await tui.handleEvent({
      type: "message_end",
      message: toolResult("same", "bash", incoming.content, true)
    });
    const rows = toolRows(tui);
    expect(rows).toHaveLength(1);
    rows[0]!.setExpanded(true);
    expect(text(rows[0]!)).toContain("incoming");
    expect(text(rows[0]!)).not.toMatch(/stale|outgoing|Exit [37]/u);
    expect(saved(session, CALL_TYPE)).toEqual([fact("same", { exitCode: 4 })]);
  });
});

it.each(["observation", "session-entry"] as const)(
  "preserves a native result and thrown error when %s fails",
  async (failure) => {
    await withSession(
      async ({ session }) => {
        const manager = session.sessionManager;
        const args = { command: 'printf "%s" "$TOOL_DISPLAY_TEST"; exit 3' };
        const path = join(manager.getCwd(), "blocked");
        await fs.mkdir(path);
        const writeArgs = { path, content: "cannot replace a directory" };
        const nativeError = await tool(session, "write")
          .execute("original-error", writeArgs)
          .catch((error: unknown) => error);
        if (!(nativeError instanceof Error)) throw new Error("Expected native write error");

        const fail = () => {
          throw new Error("display failure");
        };

        const callbacks = { started: vi.fn(fail), fact: vi.fn(fail), preview: vi.fn(fail) };
        // oxlint-disable-next-line typescript/unbound-method
        const begin = DisplaySession.prototype.beginObservation;
        const append = manager.appendCustomEntry.bind(manager);
        const notify = vi.fn<ExtensionContext["ui"]["notify"]>();
        if (failure === "observation")
          vi.spyOn(DisplaySession.prototype, "beginObservation").mockImplementation(function (
            this: DisplaySession,
            id,
            adapter
          ) {
            return begin.call(this, id, adapter) ? callbacks : undefined;
          });
        const writes = vi.spyOn(manager, "appendCustomEntry").mockImplementation((type, data) => {
          if (failure === "session-entry" && type === CALL_TYPE) return fail();

          return append(type, data);
        });

        await bind(session, notify);
        await fauxModel(session, "display-failure", [
          fauxToolCall("bash", args, { id: "native-result" }),
          fauxToolCall("write", writeArgs, { id: "native-error" })
        ]);
        await session.prompt("Run the native calls");
        expect(toolResults(session)).toMatchObject([
          {
            isError: true,
            content: [{ type: "text", text: "preserved\n\nCommand exited with code 3" }]
          },
          { isError: true, content: [{ type: "text", text: nativeError.message }] }
        ]);

        if (failure === "observation") expect(callbacks.fact).toHaveBeenCalled();
        else {
          expect(writes).toHaveBeenCalledWith(CALL_TYPE, expect.anything());
          await vi.waitFor(
            () =>
              expect(notify).toHaveBeenCalledWith(
                expect.stringContaining("call record not saved: the session write failed."),
                "warning"
              ),
            { timeout: STEP_TIMEOUT_MS }
          );
        }
      },
      { persisted: true }
    );
  }
);

it("replays a renamed call and saved facts after a fork without rerunning or observing calls", async () => {
  useStepPatchDeadline();
  await withSession(
    async ({ session, tui: createTui }) => {
      const tui = createTui();
      tui.renderSessionItems([]);
      await bind(session);
      const manager = session.sessionManager;
      const cwd = manager.getCwd();
      await fs.writeFile(join(cwd, "before.ts"), "BEFORE_TARGET");

      const streamedCall = fauxToolCall("read", { path: "before.ts" }, { id: "renamed" });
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
      const call = fauxToolCall(
        "write",
        { path: "after.ts", content: "AFTER_TARGET\n" },
        { id: streamedCall.id }
      );
      const finalized = assistantMessage([call]);
      manager.appendMessage(finalized);
      await tui.handleEvent({ type: "message_end", message: finalized });
      await tui.handleEvent({
        type: "tool_execution_start",
        toolCallId: call.id,
        toolName: call.name,
        args: call.arguments
      });
      const result = await tool(session, call.name).execute(call.id, call.arguments);
      await tui.handleEvent(executionEnd(call.id, call.name, result, false));
      const published = { ...toolResult(call.id, call.name, result.content), ...result };
      await tui.handleEvent({ type: "message_end", message: published });
      manager.appendMessage(published);

      const checkRenamed = (row: ToolExecutionComponent) => {
        row.setExpanded(true);
        expect(text(row)).toContain("after.ts");
        expect(text(row)).toContain("+AFTER_TARGET");
        expect(text(row)).not.toContain("before.ts");
      };

      checkRenamed(toolRows(tui)[0]!);

      const faux = await fauxModel(session, "display-replay");
      const timestamp = Date.now();
      faux.setResponses([
        fauxAssistantMessage(
          [
            fauxToolCall("bash", { command: "printf run >> runs.txt; exit 3" }, { id: "kept" }),
            fauxToolCall(
              "write",
              { path: "replayed.txt", content: "written line\n" },
              { id: "written" }
            )
          ],
          { timestamp }
        ),
        fauxAssistantMessage([fauxToolCall("bash", { command: "exit 4" }, { id: "second" })], {
          timestamp
        }),
        fauxAssistantMessage("done")
      ]);
      await session.prompt("Run the native commands");
      await fs.writeFile(join(cwd, "replayed.txt"), "changed on disk\n");
      await fs.writeFile(join(cwd, "after.ts"), "CHANGED_AFTER\n");
      const source = manager
        .getEntries()
        .find(
          (entry) =>
            entry.type === "message" &&
            entry.message.role === "assistant" &&
            entry.message.content.some((part) => part.type === "toolCall" && part.id === "kept")
        );
      if (!source) throw new Error("Expected the shell's assistant entry");
      const file = manager.getSessionFile();
      manager.createBranchedSession(manager.getLeafId()!);
      expect(manager.getSessionFile()).not.toBe(file);
      const fork = manager.getLeafId()!;
      const decoy = (entry: string, toolCallId: string, exitCode: number) =>
        manager.appendCustomEntry(CALL_TYPE, { entry, toolCallId, operation: true, exitCode });
      decoy(fork, "kept", 92);
      const leaf = decoy(source.id, "another-call", 93);
      manager.branch(fork);
      const wrong = decoy(source.id, "kept", 91);
      manager.branch(leaf);
      expect(manager.getEntries().map((entry) => entry.id)).toContain(wrong);
      expect(manager.getBranch().map((entry) => entry.id)).not.toContain(wrong);
      const facts = saved(session, CALL_TYPE);
      expect(facts).toContainEqual(fact("renamed", { change: { kind: "creation" } }));
      const targetReads = () =>
        [...vi.mocked(fs.open).mock.calls, ...vi.mocked(fs.readFile).mock.calls].filter(
          ([path]) => typeof path === "string" && /(?:replayed|after)\.(?:txt|ts)$/u.test(path)
        );
      vi.mocked(fs.open).mockClear();
      vi.mocked(fs.readFile).mockClear();
      await session.reload({ beforeSessionStart: () => replay(tui, session) });
      const [renamed, shell, write, second] = toolRows(tui);
      if (!renamed || !shell || !write || !second) throw new Error("Expected the replayed rows");
      for (const row of [renamed, shell, write, second]) row.setExpanded(true);
      checkRenamed(renamed);
      expect(text(renamed)).not.toContain("CHANGED_AFTER");
      expect(text(write)).toContain("written line");
      expect(text(write)).not.toContain("changed on disk");
      expect(text(shell)).toContain("Exit 3");
      expect(text(shell)).not.toMatch(/Exit 9\d/u);
      expect(text(second)).toContain("Exit 4");
      expect(targetReads()).toEqual([]);
      expect(await fs.readFile(join(cwd, "runs.txt"), "utf8")).toBe("run");
      expect(saved(session, CALL_TYPE)).toEqual(facts);
    },
    { persisted: true }
  );
});

it("keeps source terminal controls of skill listings out of rendered rows", async () => {
  await withSession(async ({ session, tui: createTui }) => {
    const tui = createTui();
    tui.renderSessionItems([]);
    await bind(session);
    const cwd = session.sessionManager.getCwd();
    const controls = ["\u001b]0;owned\u0007", "\u001b[2J", "\u001b[38;5;201m", "\u009b5n"];
    const unsafe = controls.join("");
    const details = listingSchema.parse({
      version: 1,
      directory: join(cwd, `pkg${unsafe}`),
      displayPath: `pkg${unsafe}`,
      action: "loaded",
      skills: [{ name: `deploy${unsafe}`, description: `Deploys the service${unsafe}` }],
      messageDigest: "0".repeat(64)
    });
    session.sessionManager.appendCustomMessageEntry(
      listingType,
      `Listed skills <available_skills>${unsafe}</available_skills>`,
      true,
      details
    );
    session.sessionManager.appendCustomMessageEntry(listingType, `Fallback${unsafe}`, true, {});
    replay(tui, session);
    const rows = tui.chatContainer.children.filter(
      (child) => child instanceof CustomMessageComponent
    );
    expect(rows).toHaveLength(2);
    for (const row of rows) row.setExpanded(true);
    const rendered = tui.chatContainer.render(100).join("\n");
    expect(rendered).toContain("Deploys the service");
    expect(rendered).toContain("Fallback");
    for (const control of controls) expect(rendered).not.toContain(control);
  });
});

it("leaves borrowed arguments, results, and messages unchanged through validation, rendering, and redraw", async () => {
  await withSession(async ({ session, tui: createTui }) => {
    const tui = createTui();
    tui.renderSessionItems([]);
    await bind(session);
    const history = [
      assistantMessage([
        { type: "text", text: "Reading the file" },
        fauxToolCall(
          "read",
          { path: "borrowed.ts", offset: "2", limit: 3, extra: { nested: [1, "two"] } },
          { id: "borrowed" }
        )
      ]),
      {
        ...toolResult("borrowed", "read", "first\nsecond\nthird"),
        details: { truncation: { truncated: false, lines: [1, 2, 3] } }
      }
    ];
    const before = structuredClone(history);
    tui.renderSessionItems(history);
    const [row] = toolRows(tui);
    if (!row) throw new Error("Expected the borrowed row");
    expect(text(row)).toContain("borrowed.ts");

    for (const expanded of [true, false]) {
      row.setExpanded(expanded);
      tui.chatContainer.render(100);
      tui.chatContainer.invalidate();
      tui.chatContainer.render(40);
    }

    expect(history).toEqual(before);
  });
});

it("restores only owned hooks and keeps later host, native, and mutation wrappers through reload and removal", async () => {
  const original = host.getRegisteredToolDefinition;
  await withSession(
    async ({ session, tui: createTui, extensionFactories, assertNoRegistration }) => {
      const tui = createTui();
      tui.renderSessionItems([]);
      await bind(session);

      try {
        let restored: ToolExecutionComponent | undefined;
        await session.reload({
          beforeSessionStart: () => {
            restored = readRow(session);
          }
        });
        assertNoRegistration();
        restored!.invalidate();
        expect(text(restored!)).toContain("• Read example.txt");
        const ownerExecute = vi.fn(async () => ({
          content: [{ type: "text" as const, text: "owner implementation" }],
          details: undefined
        }));
        const ownerRender = () => new Text("owner rendering");
        const nativeShell = session.getToolDefinition("bash")!;
        extensionFactories.push((pi) => {
          pi.on("session_start", () => {
            pi.registerTool({ ...nativeShell, execute: ownerExecute, renderCall: ownerRender });
          });
        });
        await session.reload();
        expect(host.getRegisteredToolDefinition.call({ session }, "bash")?.renderCall).toBe(
          ownerRender
        );
        expect(
          (await tool(session, "bash").execute("owner", { command: "exit 3" })).content
        ).toEqual([{ type: "text", text: "owner implementation" }]);
        expect(saved(session, CALL_TYPE)).toEqual([]);

        const installed = host.getRegisteredToolDefinition;
        const wrapped: string[] = [];

        const laterLookup = function (this: { session: AgentSession }, name: string) {
          wrapped.push(name);

          return installed.call(this, name);
        };

        host.getRegisteredToolDefinition = laterLookup;
        const definition = session.getToolDefinition("write")!;
        const execute = definition.execute.bind(definition);
        const laterExecute = vi.fn((...args: Parameters<typeof execute>) => execute(...args));
        definition.execute = laterExecute;

        await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
        expect(host.getRegisteredToolDefinition).toBe(laterLookup);
        expect(text(readRow(session))).not.toContain("• Read example.txt");
        expect(wrapped).toEqual(["read"]);
        expect(session.getToolDefinition("write")?.execute === laterExecute).toBe(true);
        await tool(session, "write").execute("after-removal", {
          path: "shared.txt",
          content: "later wrapper remains"
        });
        expect(laterExecute).toHaveBeenCalledOnce();
        expect(await fs.readFile(join(session.sessionManager.getCwd(), "shared.txt"), "utf8")).toBe(
          "later wrapper remains"
        );
        expect(saved(session, CALL_TYPE)).toEqual([]);
      } finally {
        host.getRegisteredToolDefinition = original;
      }
    }
  );
});

it("keeps a shell call's saved output through a timeout and drops it after a save failure", async () => {
  await withSession(async ({ session, tui: createTui }) => {
    const tui = createTui();
    tui.renderSessionItems([]);
    await bind(session);
    await fauxModel(session, "display-saved-output", [
      fauxToolCall(
        "bash",
        { command: "head -c 60000 /dev/zero | tr '\\0' x; sleep 5", timeout: 1 },
        { id: "timed-out" }
      )
    ]);
    await promptThroughHost(session, tui, "Run the long command");
    const [timedOut] = toolResults(session);
    expect(timedOut).toMatchObject({ toolCallId: "timed-out", isError: true });
    const path = JSON.stringify(timedOut).match(/Full output: ([^\s\]]+)/u)?.[1];
    if (!path) throw new Error("Expected Pi to save the full output");

    const failed = fauxToolCall("bash", { command: "yes" }, { id: "save-failed" });
    await stream(tui, assistantMessage([failed]), session);
    await tui.handleEvent({
      type: "tool_execution_start",
      toolCallId: failed.id,
      toolName: failed.name,
      args: failed.arguments
    });
    for (const details of [{ fullOutputPath: path }, { fullOutputError: "disk full" }])
      await tui.handleEvent({
        type: "tool_execution_update",
        toolCallId: failed.id,
        toolName: failed.name,
        args: failed.arguments,
        partialResult: { content: [{ type: "text", text: "y" }], details }
      });
    const thrown = { content: [{ type: "text" as const, text: "Command timed out" }], details: {} };
    await tui.handleEvent(executionEnd(failed.id, failed.name, thrown, true));
    await tui.handleEvent({
      type: "message_end",
      message: toolResult(failed.id, failed.name, thrown.content, true)
    });

    const rows = toolRows(tui);
    for (const row of rows) row.setExpanded(true);
    expect(rows.map((row) => text(row).includes(`Saved output: ${path}`))).toEqual([true, false]);
  });
});

it("keeps highlighted diff rows within the terminal width", async () => {
  useStepPatchDeadline();
  await withSession(async ({ session, tui: createTui }) => {
    const tui = createTui("regular");
    tui.renderSessionItems([]);
    await bind(session);
    const cwd = session.sessionManager.getCwd();
    await fs.writeFile(join(cwd, "example.ts"), "const rank = 1\ufe0f\u20e3;\n");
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
    expect(rows.map(stripTerminalSequences).join("\n")).toContain("const total");
    expect(rows.filter((rendered) => visibleWidth(rendered) > 80)).toEqual([]);
  });
});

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
      expect(locked).toEqual([assistants[0], rows[0]]);
      expect(notify).toHaveBeenCalledWith(
        expect.stringContaining("row hooks unavailable"),
        "warning"
      );
      expect([Object.hasOwn(rows[0]!, "invalidate"), Object.hasOwn(rows[1]!, "render")]).toEqual([
        false,
        true
      ]);
      expect(text(assistants[0]!)).not.toContain("•");
      expect(text(assistants[2]!)).toContain("• Live prose");

      assistants[1]!.invalidate = () => {
        throw new Error("later owner invalidate failure");
      };

      const dispose = interactivePrototype()[hostHook];
      expect(dispose).toBeTypeOf("function");
      expect(() => dispose?.()).not.toThrow();
      expect(interactivePrototype()[hostHook]).toBeUndefined();
      expect(notify).toHaveBeenCalledWith(expect.stringContaining("row cleanup failed"), "warning");
      expect(Object.hasOwn(rows[1]!, "render")).toBe(false);
      assistants[2]!.invalidate();
      expect(text(assistants[2]!)).toContain("Live prose");
      expect(text(assistants[2]!)).not.toContain("•");
    },
    { display: { collapsedMode: "summary" } }
  );
});

it.each([
  { target: InteractiveMode.prototype, key: "getRegisteredToolDefinition", change: "missing" },
  { target: AgentSession.prototype, key: "_refreshToolRegistry", change: "non-writable" }
] as const)(
  "keeps the session usable without registering tools when Pi's $key is $change",
  async ({ target, key, change }) => {
    const descriptor = Object.getOwnPropertyDescriptor(target, key);
    if (!descriptor || typeof descriptor.value !== "function")
      throw new Error(`Expected Pi's ${key}`);
    const changed = {
      ...descriptor,
      ...(change === "missing" ? { value: undefined } : { writable: false })
    };
    const buildRuntime = Object.getOwnPropertyDescriptor(AgentSession.prototype, "_buildRuntime");
    Object.defineProperty(target, key, changed);
    const warning = key === "_refreshToolRegistry" ? "native observation" : "original rendering";

    try {
      await withSession(
        async ({ session, tui: createTui, assertNoRegistration }) => {
          const notify = vi.fn<ExtensionContext["ui"]["notify"]>();
          await bind(session, notify);
          assertNoRegistration();
          expect(Object.getOwnPropertyDescriptor(target, key)).toEqual(changed);
          if (change === "missing") expect(interactivePrototype()[hostHook]).toBeUndefined();
          else
            expect(
              Object.getOwnPropertyDescriptor(AgentSession.prototype, "_buildRuntime")
            ).toEqual(buildRuntime);
          const tui = createTui();
          tui.renderSessionItems([]);
          expect(notify).toHaveBeenCalledWith(expect.stringContaining(warning), "warning");
          const faux = await fauxModel(
            session,
            "display-hooks",
            change === "missing"
              ? undefined
              : [fauxToolCall("bash", { command: "printf live-output" }, { id: "live-shell" })]
          );
          if (change === "missing") faux.setResponses([fauxAssistantMessage("done")]);
          await promptThroughHost(session, tui, "Reply");
          tui.toggleToolOutputExpansion?.();
          if (change !== "missing") expect(transcriptText(tui)).toContain("live-output");
          expect(transcriptText(tui)).toContain("done");
        },
        { display: { collapsedMode: "summary" } }
      );
    } finally {
      Object.defineProperty(target, key, descriptor);
    }
  }
);
