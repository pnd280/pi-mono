import type {
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionContext
} from "@earendil-works/pi-coding-agent";
import { z } from "zod";

import { participantIdSchema, rendezvous, report, uiNotify } from "../coordination/index.ts";
import { lazyImport } from "../lazy-import/index.ts";
import { notice } from "../notices/index.ts";
import {
  loadScopedSettings,
  replaceSettingsField,
  settingsPaths,
  type SettingsScope
} from "../settings-file/index.ts";
import { compactDisplayText, displayText, styledOutput } from "../tui/terminal-text/index.ts";
import type { OrderSettingsScope } from "./order-view.ts";

type WorkingMessageAPI = Pick<ExtensionAPI, "events" | "on" | "registerCommand">;

export type WorkingMessageHandle = {
  setText(text?: string): void;
  dispose(): void;
};

const componentSchema = z.object({
  id: participantIdSchema,
  label: z.string().trim().min(1).max(200),
  contributor: z.string().trim().min(1).max(200)
});

type Component = z.infer<typeof componentSchema>;

type Item = {
  readonly pi: WorkingMessageAPI;
  readonly component: Component | undefined;
  text: string;
};

const protocol = { name: "working-message", version: 4 };

const settingsKey = "workingMessage";
const orderSchema = z
  .array(z.string().min(1).max(200))
  .max(1000)
  .transform((ids) => [...new Set(ids)]);
const sectionSchema = z.looseObject({ order: orderSchema.optional() });

const loadMenuModules = lazyImport(() =>
  Promise.all([import("./order-view.ts"), import("../tui/responsive-custom-ui/index.ts")])
);

export function registerWorkingMessage(
  pi: WorkingMessageAPI,
  component: Component
): WorkingMessageHandle {
  const parsed = componentSchema.parse(component);

  return join(pi).track({ pi, component: parsed, text: "" }, (text) => oneLine(displayText(text)));
}

export function overrideWorkingMessage(pi: WorkingMessageAPI): WorkingMessageHandle {
  return join(pi).track({ pi, component: undefined, text: "" }, (text) =>
    oneLine(styledOutput(text))
  );
}

function join(pi: WorkingMessageAPI): WorkingMessage {
  const coordinator = rendezvous(pi.events, protocol, () => new WorkingMessage());
  coordinator.join(pi);

  return coordinator;
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function completeOrder(order: readonly string[], available: readonly string[]): string[] {
  return [...new Set([...order, ...[...available].sort()])];
}

class OrderSettings {
  readonly paths: Record<SettingsScope, string>;

  constructor(private readonly options: { cwd: string; projectTrusted: boolean }) {
    this.paths = settingsPaths(options.cwd);
  }

  get projectTrusted(): boolean {
    return this.options.projectTrusted;
  }

  load(): Record<SettingsScope, string[] | undefined> & { warnings: string[] } {
    const { global, project, warnings } = loadScopedSettings(
      settingsKey,
      sectionSchema,
      this.options
    );

    return { global: global?.value.order, project: project?.value.order, warnings };
  }

  save(scope: SettingsScope, order: readonly string[]): void {
    if (scope === "project" && !this.projectTrusted)
      throw new Error("Trust this project before saving project settings.");
    const parsed = orderSchema.safeParse(order);
    if (!parsed.success)
      throw new Error("Cannot save this component order: too many or invalid component ids.");

    try {
      replaceSettingsField(this.paths[scope], {
        key: settingsKey,
        field: "order",
        value: parsed.data
      });
    } catch (cause) {
      throw new Error(
        `Check access, JSON, size and locks.\nFile: ${compactDisplayText(this.paths[scope])}`,
        { cause }
      );
    }
  }
}

class WorkingMessage {
  private readonly items = new Set<Item>();
  private readonly joined = new WeakSet<WorkingMessageAPI>();
  private readonly live = new WeakSet<WorkingMessageAPI>();
  private readonly reported = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private readonly lifetime = new AbortController();
  private writer: ((text: string | undefined) => void) | undefined;
  private written: string | undefined;
  private order: string[] = [];
  private settings: OrderSettings | undefined;
  private commandRegistered = false;
  private menuOpen = false;

  join(pi: WorkingMessageAPI): void {
    if (this.joined.has(pi)) return;
    this.joined.add(pi);
    pi.on("session_start", (_event, ctx) => this.start(pi, ctx));
    pi.on("session_shutdown", () => this.shutdown());
  }

  track(item: Item, normalize: (text: string) => string): WorkingMessageHandle {
    this.items.add(item);
    this.publish();

    return {
      setText: (text) => {
        if (!this.items.has(item)) return;
        const normalized = normalize(text ?? "");
        if (item.text === normalized) return;
        item.text = normalized;

        if (!item.component) {
          this.items.delete(item);
          this.items.add(item);
        }

        this.publish();
      },
      dispose: () => {
        if (this.items.delete(item)) this.publish();
      }
    };
  }

  private start(pi: WorkingMessageAPI, ctx: ExtensionContext): void {
    this.live.add(pi);

    if (!this.settings) {
      this.settings = new OrderSettings({ cwd: ctx.cwd, projectTrusted: ctx.isProjectTrusted() });
      const preferences = this.settings.load();
      this.order = preferences.project ?? preferences.global ?? [];
      if (ctx.mode === "tui")
        for (const warning of preferences.warnings)
          notice(ctx, `@pi-mono/libs: ${warning}`, "warning");
    }

    this.writer = ctx.mode === "tui" ? (text) => ctx.ui.setWorkingMessage(text) : undefined;
    this.written = this.text();
    this.writer?.(this.written);

    for (const [id, item] of this.components())
      if (!item && !this.reported.has(id)) {
        this.reported.add(id);
        report(
          uiNotify(ctx),
          `@pi-mono/libs: working-message component ${id} is registered more than once, so it is not shown.`,
          "warning"
        );
      }

    if (
      !this.commandRegistered &&
      [...this.items].some((item) => item.pi === pi && item.component !== undefined)
    ) {
      this.commandRegistered = true;
      pi.registerCommand("working-message", {
        description: "Inspect and reorder working-message components",
        handler: (args, commandCtx) => this.openOrder(args, commandCtx)
      });
    }
  }

  private shutdown(): void {
    this.lifetime.abort();
    this.items.clear();
    this.publish();
    this.writer = undefined;
    this.listeners.clear();
  }

  private async openOrder(args: string, ctx: ExtensionCommandContext): Promise<void> {
    if (ctx.mode !== "tui") {
      ctx.ui.notify("/working-message requires interactive TUI mode.", "error");

      return;
    }

    if (args.trim()) {
      ctx.ui.notify("Usage: /working-message", "error");

      return;
    }

    const store = this.settings;
    if (!store || this.lifetime.signal.aborted || this.menuOpen) return;
    const preferences = store.load();
    const ids = this.snapshot().map((entry) => entry.id);
    const scopeIds: SettingsScope[] = store.projectTrusted ? ["global", "project"] : ["global"];
    const scopes = scopeIds.map((id): OrderSettingsScope => ({
      id,
      destination: store.paths[id],
      isSet: preferences[id] !== undefined,
      order: completeOrder(preferences[id] ?? [], ids),
      ...(id === "project" && { inheritFrom: "global" })
    }));
    const items = () =>
      this.snapshot().map((entry) => ({
        id: entry.id,
        label: `${entry.label} [${entry.contributor}]`,
        description: entry.text || "inactive"
      }));
    const ui = ctx.ui;
    const lifetime = this.lifetime.signal;
    const signal = ctx.signal ? AbortSignal.any([ctx.signal, lifetime]) : lifetime;

    let stopUpdates = () => {};

    this.menuOpen = true;

    try {
      const [{ OrderSettingsView }, { openResponsiveCustomUI }] = await loadMenuModules();
      if (signal.aborted) return;
      await openResponsiveCustomUI({
        ui,
        signal,
        useOverlay: () => false,
        create: (tui, theme, keys, close) => {
          const view = new OrderSettingsView({
            items: items(),
            scopes,
            initialScope: preferences.project ? "project" : "global",
            warnings: preferences.warnings,
            theme,
            keys,
            rows: () => tui.terminal.rows,
            requestRender: () => tui.requestRender(),
            close,
            save: (destination, order) => {
              if (lifetime.aborted) throw new Error("This session has ended.");
              store.save(destination, order);
              const saved = store.load();
              this.order = saved.project ?? saved.global ?? [];
              this.publish();

              return {
                overridden: destination === "global" && saved.project !== undefined,
                warnings: saved.warnings
              };
            }
          });
          const update = () => view.updateItems(items());
          this.listeners.add(update);
          stopUpdates = () => this.listeners.delete(update);

          return view;
        }
      });
    } finally {
      stopUpdates();
      this.menuOpen = false;
    }
  }

  private components(): Map<string, Item | undefined> {
    const components = new Map<string, Item | undefined>();

    for (const item of this.items)
      if (item.component && this.live.has(item.pi))
        components.set(item.component.id, components.has(item.component.id) ? undefined : item);

    return components;
  }

  private snapshot(): (Component & { text: string })[] {
    const components = this.components();

    return completeOrder(this.order, [...components.keys()]).flatMap((id) => {
      const item = components.get(id);

      return item?.component ? [{ ...item.component, text: item.text }] : [];
    });
  }

  private text(): string | undefined {
    let override = "";
    for (const item of this.items)
      if (!item.component && item.text && this.live.has(item.pi)) override = item.text;
    if (override) return override;

    return (
      this.snapshot()
        .map((entry) => entry.text)
        .filter(Boolean)
        .join(" · ") || undefined
    );
  }

  private publish(): void {
    const text = this.text();

    if (this.writer && text !== this.written) {
      this.written = text;
      this.writer(text);
    }

    for (const listener of this.listeners) listener();
  }
}
