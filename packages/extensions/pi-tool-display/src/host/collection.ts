import { randomUUID } from "node:crypto";

import { validateToolArguments, type JsonObject } from "@earendil-works/pi-ai";
import {
  sessionEntryToContextMessages,
  type AgentSession,
  type AgentSessionEvent,
  type ExtensionAPI,
  type ExtensionContext,
  type ToolInfo
} from "@earendil-works/pi-coding-agent";

import { observeMutationDefinition } from "../file-mutations/index.ts";
import type { DisplayFailure } from "../interpretation.ts";
import {
  displayMutationSink,
  nestedMutationSink,
  observeNativeDefinition
} from "../observation/native.ts";
import type { DisplaySettings } from "../settings.ts";
import { executionOutcome, hostToolResult, TranscriptMessages } from "../transcript/messages.ts";
import { DisplaySession, type ToolSnapshot } from "../transcript/session.ts";
import { displaySettings } from "./configuration.ts";
import { observeNativeTools } from "./native-tools/index.ts";
import { selectAdapter } from "./selection.ts";

export class DisplayCollector {
  readonly sessionId: string;
  display: DisplaySession;
  readonly settings: DisplaySettings;
  private messages = new TranscriptMessages(true);
  private events = new WeakSet<AgentSessionEvent>();
  private unsubscribe: () => void;
  private active = true;
  private expanded = () => false;
  private savedPaths = new Map<string, string>();

  constructor(
    private readonly session: AgentSession,
    private owner: DisplayCollectors,
    private append: ExtensionAPI["appendEntry"]
  ) {
    this.sessionId = session.sessionManager.getSessionId();
    this.settings = displaySettings(session);
    this.settings.warnings.forEach((text) => owner.warning(text));
    this.display = this.createDisplay();
    this.unsubscribe = session.subscribe((event) => this.event(event));
  }

  private createDisplay(): DisplaySession {
    return new DisplaySession({
      runtime: randomUUID(),
      cwd: this.session.sessionManager.getCwd(),
      history: this.session.sessionManager,
      tools: () => this.owner.tools(this.session, this.settings),
      onFailure: (failure) => this.owner.failure(failure),
      expanded: () => this.expanded(),
      warn: (text) => this.owner.warning(text),
      savedPaths: this.savedPaths,
      append: (type, data) => {
        if (this.active && this.sessionId === this.session.sessionManager.getSessionId())
          this.append(type, data);
      }
    });
  }

  reconstruct(): DisplaySession {
    const groups = this.display.groupExpansion();

    if (!this.session.isStreaming) {
      this.display.dispose();
      this.display = this.createDisplay();
      this.messages = new TranscriptMessages(true);
    }

    this.display.restoreGroups(groups);

    return this.display;
  }

  attach(expanded: () => boolean): () => void {
    this.expanded = expanded;

    return () => {
      if (this.expanded === expanded) this.expanded = () => false;
    };
  }

  event(event: AgentSessionEvent): void {
    if (!this.active || this.events.has(event)) return;
    this.events.add(event);

    try {
      if ("parentToolCallId" in event && event.parentToolCallId) return;

      const display = this.display;

      this.message(event);

      if (event.type === "tool_execution_start") display.queued(event.toolCallId);
      if (event.type === "tool_execution_update")
        display.result(event.toolCallId, hostToolResult(event.partialResult), {
          outcome: "success",
          partial: true
        });
      if (event.type === "tool_execution_end")
        display.result(event.toolCallId, hostToolResult(event.result), {
          outcome: executionOutcome(event.isError, this.session.agent.signal),
          durationMs: event.durationMs
        });
      if (event.type === "agent_end") display.coordinator.settle();
    } catch {
      this.owner.warning("collection unavailable for this event; keeping original execution.");
    }
  }

  private message(event: AgentSessionEvent): void {
    if (
      event.type === "message_start" ||
      event.type === "message_update" ||
      event.type === "message_end"
    ) {
      const index =
        event.type === "message_update" && "contentIndex" in event.assistantMessageEvent
          ? event.assistantMessageEvent.contentIndex
          : undefined;
      const message = this.messages.read(event.message, index, event.type !== "message_start");
      const attempts = this.session.retryAttempt;
      if (
        message?.kind === "assistant" &&
        message.interruption?.outcome === "cancelled" &&
        attempts > 0
      )
        message.interruption.text = `Aborted after ${attempts} retry attempt${attempts > 1 ? "s" : ""}`;
      this.display.message(message, "live", event.type === "message_end");
    }

    if (event.type === "entry_appended" && event.entry.type === "custom_message")
      for (const message of sessionEntryToContextMessages(event.entry))
        this.display.message(this.messages.read(message), "live");
  }

  dispose(): void {
    if (!this.active) return;
    this.unsubscribe();
    this.display.dispose();
    this.active = false;
  }
}

function validatedArgs(tool: ToolInfo, args: unknown): unknown {
  try {
    return validateToolArguments(
      { name: tool.name, description: tool.description, parameters: tool.parameters },
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion
      { type: "toolCall", id: "", name: tool.name, arguments: args as JsonObject }
    );
  } catch {
    return args;
  }
}

export class DisplayCollectors {
  private active = true;
  private runtimes = new WeakMap<ExtensionContext["sessionManager"], AgentSession>();
  private collectors = new Map<AgentSession, DisplayCollector>();
  private native;
  private warned = new Set<string>();
  private manager: ExtensionContext["sessionManager"] | undefined;

  constructor(
    private append: ExtensionAPI["appendEntry"],
    private warn: (message: string) => void
  ) {
    this.native = observeNativeTools({
      names: ["bash", "powershell", "edit", "write"],
      eligible: (session, name) => this.eligible(session, name),
      wrap: (session, original, settings) => {
        const { name } = original;
        const display = () => this.collectors.get(session)?.display;
        if (name === "bash" || name === "powershell")
          return observeNativeDefinition(original, settings, (id) =>
            display()?.beginObservation(id, `pi:${name}`)
          );

        return observeMutationDefinition(original, settings.cwd, (id) => {
          if (!this.eligible(session, name)) return undefined;
          const sink = display()?.beginObservation(id, `pi:${name}`);
          if (sink) return displayMutationSink(sink, name);
          const nested = display()?.beginNestedObservation(id);

          return nested ? nestedMutationSink(nested) : undefined;
        });
      },
      refreshed: (session) => {
        this.runtimes.set(session.sessionManager, session);
        this.collectors.get(session)?.display.refreshAdapters();
      },
      warning: (text) => this.warning(text)
    });
  }

  private eligible(session: AgentSession, name: string): boolean {
    const settings = this.collectors.get(session)?.settings;

    return (
      this.active &&
      !!settings?.valid &&
      (settings.rendererOverrides.get(name) ?? "auto") === "auto"
    );
  }

  warning(text: string): void {
    if (this.warned.has(text)) return;
    this.warned.add(text);

    try {
      this.warn(`pi-tool-display: ${text}`);
    } catch {}
  }

  failure({ kind, adapter }: DisplayFailure): void {
    this.warning(
      kind === "adapter"
        ? `display adapter ${adapter.id} failed; its calls render generically.`
        : `display renderer failed for ${adapter.id} calls; they render generically.`
    );
  }

  tools(session: AgentSession, configuration: DisplaySettings): ToolSnapshot {
    let tools: Map<string, ToolInfo> | undefined;
    const registered = (name: string) =>
      (tools ??= new Map(session.getAllTools().map((tool) => [tool.name, tool]))).get(name);

    return {
      adapter: (name) => {
        const definition = session.getToolDefinition(name);
        const info = registered(name);

        return selectAdapter({
          settings: configuration,
          name,
          original:
            definition && session.extensionRunner.resolveToolRenderers(name, () => definition),
          native: this.native.isNative(session, name, info),
          info
        });
      },
      args: (name, args) => {
        const info = registered(name);

        return info ? validatedArgs(info, args) : args;
      }
    };
  }

  owns(session: AgentSession): boolean {
    return this.active && (this.manager === undefined || this.manager === session.sessionManager);
  }

  get(session: AgentSession): DisplayCollector | undefined {
    if (!this.owns(session)) return;
    let collector = this.collectors.get(session);

    if (collector && collector.sessionId !== session.sessionManager.getSessionId()) {
      collector.dispose();
      this.collectors.delete(session);
      collector = undefined;
    }

    if (collector) return collector;
    collector = new DisplayCollector(session, this, this.append);
    this.collectors.set(session, collector);
    const tools = this.tools(session, collector.settings);
    if (
      ["bash", "powershell", "edit", "write"].some(
        (name) => tools.adapter(name)?.id === `pi:${name}`
      )
    )
      this.native.bind(session);

    return collector;
  }

  start(manager: ExtensionContext["sessionManager"]): void {
    this.manager = manager;

    for (const [session, collector] of this.collectors)
      if (session.sessionManager !== manager) {
        collector.dispose();
        this.collectors.delete(session);
      }

    const session = this.runtimes.get(manager);
    if (session) this.get(session);
  }

  dispose(): void {
    if (!this.active) return;
    this.active = false;
    for (const collector of this.collectors.values()) collector.dispose();
    this.collectors.clear();
    this.native.dispose();
  }
}
