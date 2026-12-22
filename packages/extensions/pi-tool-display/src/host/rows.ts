import {
  AssistantMessageComponent,
  CustomMessageComponent,
  ToolExecutionComponent,
  type AgentSessionEvent
} from "@earendil-works/pi-coding-agent";
import type { Component } from "@earendil-works/pi-tui";
import { OwnedHooks } from "@pi-mono/libs/owned-hooks";

import { nestedMessage } from "../adapters/pi-nested-instructions/notices.ts";
import type {
  DisplayAction,
  DisplayCall,
  SummaryNotice,
  ToolDisplayAdapter
} from "../contracts.ts";
import { createToolDisplayRenderers } from "../rendering/cards.ts";
import type {
  CardRendererOptions,
  DisplayTheme,
  ToolDisplayRenderers
} from "../rendering/types.ts";
import type { TranscriptCoordinator } from "../transcript/coordinator.ts";
import { record } from "../values.ts";
import { assistantBoundaryKind, bindAssistantPresentation } from "./assistant.ts";
import type { Host, RenderDefinition } from "./compatibility.ts";
import { bindRowChrome } from "./row-layout.ts";

type RowHost = Pick<Host, "ui" | "chatContainer" | "toolOutputExpanded" | "streamingComponent">;

export type RowFailureStage = "bind" | "release";

type RowOptions = {
  styleAssistant: boolean;
  chrome: boolean;
  syncMode?: () => void;
  action: (action: DisplayAction) => void;
  failed: (stage: RowFailureStage) => void;
};

export class TranscriptRows {
  private binding: RowBinding | undefined;

  constructor(private host: RowHost) {}

  attach(coordinator: TranscriptCoordinator, options: RowOptions): void {
    this.release();
    const binding: RowBinding = new RowBinding(this.host, coordinator, {
      ...options,
      active: () => this.binding === binding
    });
    this.binding = binding;
  }

  release(): void {
    const binding = this.binding;
    this.binding = undefined;
    binding?.dispose();
  }

  definition(
    definition: RenderDefinition,
    name: string,
    adapter: ToolDisplayAdapter,
    options: Pick<CardRendererOptions, "showParameters" | "onFailure">
  ): RenderDefinition {
    const binding = this.binding;
    let renderers: ToolDisplayRenderers | undefined;

    const resolve = (id: string): ToolDisplayRenderers => {
      if (renderers) return renderers;
      const call = binding?.claimCall(name, id);
      if (!binding || !call)
        return (renderers = createToolDisplayRenderers(name, adapter, options));

      renderers = createToolDisplayRenderers(name, adapter, {
        ...options,
        binding: { call, coordinator: binding.coordinator }
      });
      binding.retainDefinition(view, call, () => {
        renderers = createToolDisplayRenderers(name, adapter, options);
      });

      return renderers;
    };

    const slots: ToolDisplayRenderers = {
      renderShell: "self",
      renderCall(args, theme, context) {
        binding?.useTheme(theme);

        return resolve(context.toolCallId).renderCall(args, theme, context);
      },
      renderResult(result, options, theme, context) {
        binding?.useTheme(theme);

        return resolve(context.toolCallId).renderResult(result, options, theme, context);
      }
    };
    const view = { ...definition, ...slots };

    return view;
  }

  insert<T>(run: () => T, message?: unknown): T {
    const binding = this.binding;
    binding?.indexChildren();
    const result = run();
    binding?.finishInsertion(message);

    return result;
  }

  addMessage<T>(message: unknown, run: () => T): T {
    if (record(message).role !== "assistant") return this.insert(run, message);
    const binding = this.binding;
    const result = run();
    binding?.assistantBoundary(this.host.chatContainer.children.at(-1));

    return result;
  }

  async handleEvent(type: AgentSessionEvent["type"], handle: () => Promise<void>): Promise<void> {
    const host = this.host;
    const binding = this.binding;
    const streaming = host.streamingComponent;
    const inserts = type === "compaction_end" || type === "agent_settled";
    if (inserts) binding?.indexChildren();
    await handle();
    if (inserts) this.binding?.finishInsertion();

    if (binding && this.binding === binding) {
      binding.assistantBoundary(host.streamingComponent ?? streaming);
      binding.bind();
    }
  }

  bind(): void {
    this.binding?.bind();
  }

  redrawn(): boolean {
    return this.binding?.redrawn() ?? true;
  }
}

function rowDefinition(row: ToolExecutionComponent): object | undefined {
  const definition = record(row).toolDefinition;

  return definition !== null && typeof definition === "object" ? definition : undefined;
}

class RowBinding {
  private disposers: (() => void)[] = [];
  private bound = new WeakSet<ToolExecutionComponent>();
  private assistants = new WeakSet<AssistantMessageComponent>();
  private notices = new WeakSet<CustomMessageComponent>();
  private boundaryOwners = new Set<Component>();
  private trailingNotices = new Map<DisplayCall, CustomMessageComponent>();
  private pendingCalls = new Map<string, { calls: DisplayCall[]; next: number }>();
  private unindexedCalls: MapIterator<DisplayCall>;
  private indexedCalls = 0;
  private definitions = new WeakMap<object, { call: DisplayCall; unbind: () => void }>();
  private children: readonly Component[] | undefined;
  private indexedChildren = 0;
  private lastChild: Component | undefined;
  private lastCall: DisplayCall | undefined;
  private components = new Set<Component>();
  private predecessors = new WeakMap<Component, DisplayCall>();
  private pendingRows = new Set<ToolExecutionComponent>();
  private theme: DisplayTheme | undefined;
  private reportingFailure = false;
  constructor(
    private host: RowHost,
    readonly coordinator: TranscriptCoordinator,
    private options: RowOptions & { active: () => boolean }
  ) {
    this.unindexedCalls = coordinator.calls.values();
  }
  claimCall(name: string, id: string): DisplayCall | undefined {
    if (!this.options.active()) return;

    while (this.indexedCalls < this.coordinator.calls.size) {
      const entry = this.unindexedCalls.next();
      if (entry.done) break;
      const call = entry.value;
      const queue = this.pendingCalls.get(call.reference.toolCallId) ?? { calls: [], next: 0 };
      queue.calls.push(call);
      this.pendingCalls.set(call.reference.toolCallId, queue);
      this.indexedCalls++;
    }

    const queue = this.pendingCalls.get(id);
    const call = queue?.calls[queue.next];
    if (!queue || call?.name !== name) return undefined;
    queue.next++;
    if (queue.next === queue.calls.length) this.pendingCalls.delete(id);

    return call;
  }
  retainDefinition(definition: object, call: DisplayCall, unbind: () => void): void {
    this.definitions.set(definition, { call, unbind });
  }
  useTheme(theme: DisplayTheme): void {
    this.theme = theme;
  }
  private rowCall(row: ToolExecutionComponent): DisplayCall | undefined {
    const definition = rowDefinition(row);

    return definition && this.definitions.get(definition)?.call;
  }
  indexChildren(): Component[] {
    if (!this.options.active()) return [];
    const children = this.host.chatContainer.children;
    const previous = this.components;

    if (
      children !== this.children ||
      children.length < this.indexedChildren ||
      (this.indexedChildren > 0 && children[this.indexedChildren - 1] !== this.lastChild)
    ) {
      this.children = children;
      this.indexedChildren = 0;
      this.lastCall = undefined;
      this.components = new Set();
      this.predecessors = new WeakMap();
      this.pendingRows.clear();
    }

    const added: Component[] = [];

    for (; this.indexedChildren < children.length; this.indexedChildren++) {
      const child = children[this.indexedChildren];
      if (!child) continue;
      if (!previous.has(child)) added.push(child);
      this.components.add(child);
      if (this.lastCall) this.predecessors.set(child, this.lastCall);
      if (!(child instanceof ToolExecutionComponent)) continue;
      const call = this.rowCall(child);
      if (call) this.lastCall = call;
      if (call && !this.bound.has(child)) this.pendingRows.add(child);
    }

    this.lastChild = children.at(-1);

    return added;
  }
  redrawn(): boolean {
    return this.host.chatContainer.children !== this.children;
  }
  finishInsertion(message?: unknown): void {
    const added = this.indexChildren();

    if (this.reportingFailure) {
      for (const component of added) this.groupBoundaryBefore(component);

      return;
    }

    const nested = nestedMessage(message);

    for (const component of added) {
      if (
        nested &&
        this.options.chrome &&
        this.options.styleAssistant &&
        component instanceof CustomMessageComponent &&
        this.bindNotice(component, nested.summary)
      )
        continue;
      this.boundaryBefore(component);
    }
  }
  private bindNotice(row: CustomMessageComponent, summary: SummaryNotice | undefined): boolean {
    const children = this.host.chatContainer.children;
    let owner: ToolExecutionComponent | undefined;

    for (let index = children.indexOf(row) - 1; index >= 0; index--) {
      const previous = children[index];
      if (previous instanceof CustomMessageComponent && this.notices.has(previous)) continue;
      if (
        previous instanceof AssistantMessageComponent &&
        assistantBoundaryKind(previous) !== "run"
      )
        continue;
      if (previous instanceof ToolExecutionComponent) owner = previous;
      break;
    }

    const anchorRow = owner;
    const anchor = anchorRow && this.rowCall(anchorRow);
    if (!anchorRow || !anchor) return false;
    const release = this.installed(() =>
      bindRowChrome(row, anchor, this.coordinator, {
        active: () => this.options.active() && this.rowCall(anchorRow) === anchor,
        theme: () => this.theme,
        tail: () => this.trailingNotices.get(anchor) === row
      })
    );
    if (!release) return false;
    this.disposers.push(release);
    this.notices.add(row);
    this.trailingNotices.set(anchor, row);
    this.boundaryOwners.add(row);
    this.coordinator.setBoundary(row, anchor, "group");
    if (summary) this.coordinator.addSummaryNotice(anchor, summary);
    this.disposers.push(
      this.coordinator.attach(anchor, {
        invalidate: () => {
          row.invalidate();
          this.host.ui.requestRender();
        },
        requestRender: () => this.host.ui.requestRender(),
        setExpanded: () => {}
      })
    );

    return true;
  }
  private precedingCall(component: Component): DisplayCall | undefined {
    if (!this.options.active()) return;
    this.indexChildren();

    return this.predecessors.get(component);
  }
  private groupBoundaryBefore(component: Component): void {
    const call = this.precedingCall(component);
    if (!call) return;
    this.boundaryOwners.add(component);
    this.coordinator.setBoundary(component, call, "group");
  }
  private boundaryBefore(component: Component): void {
    const call = this.precedingCall(component);

    if (call) this.coordinator.boundary(call);
  }
  assistantBoundary(component: Component | undefined): void {
    if (!this.options.active()) return;
    if (!(component instanceof AssistantMessageComponent)) return;

    if (this.options.styleAssistant && !this.assistants.has(component)) {
      this.assistants.add(component);
      const dispose = this.installed(() =>
        bindAssistantPresentation(component, () => {
          if (this.options.active()) this.assistantBoundary(component);
        })
      );
      if (dispose) this.disposers.push(dispose);
    }

    const kind = assistantBoundaryKind(component);
    this.boundaryOwners.add(component);
    this.coordinator.setBoundary(component, kind ? this.precedingCall(component) : undefined, kind);
  }
  bind(): void {
    if (!this.options.active()) return;
    this.indexChildren();

    for (const child of this.pendingRows) {
      this.pendingRows.delete(child);
      const call = this.rowCall(child);
      if (call) this.bindRow(child, call);
    }
  }
  private bindRow(child: ToolExecutionComponent, call: DisplayCall): void {
    const coordinator = this.coordinator;
    const cleanup: (() => void)[] = [];

    const release = () => {
      for (const run of cleanup.splice(0).reverse()) run();
    };

    try {
      if (this.options.chrome)
        cleanup.push(
          bindRowChrome(child, call, coordinator, {
            action: this.options.action,
            active: this.options.active,
            theme: () => this.theme,
            tail: () => !this.trailingNotices.has(call)
          })
        );
      // oxlint-disable-next-line typescript/unbound-method
      const previous = child.setExpanded;

      const setExpanded = (expanded: boolean) => {
        if (this.options.active()) {
          this.options.syncMode?.();
          coordinator.expand(call, expanded);
        } else previous.call(child, expanded);
      };

      const hooks = new OwnedHooks();
      hooks.replace(child, "setExpanded", setExpanded);
      cleanup.push(() => hooks.restore());
      cleanup.push(
        coordinator.attach(call, {
          invalidate: () => {
            child.invalidate();
            this.host.ui.requestRender();
          },
          requestRender: () => this.host.ui.requestRender(),
          setExpanded: (expanded) => previous.call(child, expanded)
        })
      );
      this.disposers.push(release);
      this.bound.add(child);
      previous.call(
        child,
        coordinator.group(call)?.expanded ??
          (coordinator.mode === "verbose" || this.host.toolOutputExpanded)
      );
    } catch {
      this.bound.delete(child);
      const index = this.disposers.indexOf(release);
      if (index >= 0) this.disposers.splice(index, 1);
      release();
      this.standalone(child, call);
      this.bindFailed();
    }
  }
  private standalone(child: ToolExecutionComponent, call: DisplayCall): void {
    const definition = rowDefinition(child);

    if (definition) {
      this.definitions.get(definition)?.unbind();
      this.definitions.delete(definition);
    }

    this.boundaryBefore(child);
    this.coordinator.boundary(call);
    child.invalidate();
  }
  private installed<T>(install: () => T): T | undefined {
    try {
      return install();
    } catch {
      this.bindFailed();

      return undefined;
    }
  }
  private bindFailed(): void {
    this.reportingFailure = true;

    try {
      this.options.failed("bind");
    } finally {
      this.reportingFailure = false;
    }
  }
  dispose(): void {
    let failed = false;

    for (const dispose of this.disposers.splice(0)) {
      try {
        dispose();
      } catch {
        failed = true;
      }
    }

    this.coordinator.batch(() => {
      for (const owner of this.boundaryOwners) this.coordinator.setBoundary(owner);
    });
    this.boundaryOwners.clear();
    this.pendingCalls.clear();
    this.pendingRows.clear();
    this.trailingNotices.clear();
    this.components.clear();
    this.children = undefined;
    this.lastChild = undefined;
    this.lastCall = undefined;
    this.predecessors = new WeakMap();
    if (failed) this.options.failed("release");
  }
}
