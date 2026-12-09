import { isDeepStrictEqual } from "node:util";

import type { ExtensionAPI, Theme } from "@earendil-works/pi-coding-agent";
import {
  Container,
  MouseRegion,
  Spacer,
  wrapTextWithAnsi,
  type Component,
  type TuiMouseEvent,
  type TuiMouseEventResult
} from "@earendil-works/pi-tui";
import { OwnedHooks } from "@pi-mono/libs/owned-hooks";

import { builtinText, gitChangesId } from "./builtins.ts";
import { GitChanges } from "./git-changes.ts";
import { inspectedPiVersion, widgetRendererCompatible, type WidgetHost } from "./host.ts";
import { regions, resolveLayout, type Layout, type Placement, type Region } from "./layout.ts";
import { clip, RegionRenderer, type Rendered } from "./render.ts";

type Registered = Placement & { component: Component; available: boolean };

const aboveEditorSpacing = 1;

const nativeRegions = ["aboveEditor", "belowEditor"] as const;

type NativeRegion = (typeof nativeRegions)[number];

function textComponent(text: string): Component {
  let wrapped: { width: number; lines: string[] } | undefined;

  return {
    render: (width) => {
      if (wrapped?.width !== width) wrapped = { width, lines: wrapTextWithAnsi(text, width) };

      return wrapped.lines;
    },
    invalidate() {
      wrapped = undefined;
    }
  };
}

const emptyComponent = textComponent("");

export class WidgetCoordinator {
  private readonly hooks = new OwnedHooks();
  private readonly rendererHooks = new OwnedHooks();
  private renderer: WidgetHost["renderer"] | undefined;
  private readonly registry = new Map<string, Registered>();
  private readonly texts = new Map<string, { key: string; component: Component }>();
  private resolved: { base: Layout | undefined; signature: string; layout: Layout } | undefined;
  private readonly regionRenderers: Record<Region, RegionRenderer> = {
    aboveEditor: new RegionRenderer(),
    belowEditor: new RegionRenderer(),
    footer: new RegionRenderer()
  };
  private readonly components: Record<Region, Component>;
  private measured: { width: number; rendered: Record<Region, Rendered> } | undefined;
  private cache: { width: number; height: number; rendered: Record<Region, Rendered> } | undefined;
  private frame: Record<Region, Rendered> | undefined;
  private saved: Layout | undefined;
  private draft: Layout | undefined;
  private readonly verbose = { context: false, tokens: false };
  private readonly git: GitChanges;
  private entryCount: number | undefined;
  private active = true;
  private readonly nativeFooter: WidgetHost["setExtensionFooter"];
  private unsubscribe: (() => void) | undefined;

  constructor(
    private readonly host: WidgetHost,
    private readonly theme: () => Theme,
    private readonly warn: (message: string) => void,
    exec: ExtensionAPI["exec"]
  ) {
    if (host.customFooter)
      throw new Error(
        "pi-editor-widgets: footer conflict. Disable the other footer extension and /reload; native widgets and statuses remain supported."
      );
    this.git = new GitChanges(
      exec,
      () => host.session.sessionManager.getCwd(),
      () => host.ui.requestRender()
    );
    this.nativeFooter = host.setExtensionFooter;
    const aboveEditor = new Container();
    aboveEditor.addChild(new Spacer(aboveEditorSpacing));
    aboveEditor.addChild(this.regionComponent("aboveEditor"));
    this.components = {
      aboveEditor,
      belowEditor: this.regionComponent("belowEditor"),
      footer: this.regionComponent("footer")
    };

    const switchMode = host.switchTuiMode.bind(host);
    const renderWidgets = host.renderWidgets.bind(host);

    try {
      this.bindRenderer();
      if (!this.active) return;
      this.hooks.replace(host, "switchTuiMode", (...args) => {
        try {
          return switchMode(...args);
        } finally {
          if (this.active) this.bindRenderer();
        }
      });
      this.hooks.replace(host, "renderWidgets", () => {
        if (!this.active) return renderWidgets();
        this.mount();
        host.ui.requestRender();
      });
      this.hooks.replace(host, "setExtensionFooter", (factory) => {
        if (this.active) {
          if (factory)
            this.warn(
              "pi-editor-widgets: footer conflict. Coordinator released; disable the competing footer extension and /reload."
            );
          this.dispose();
        }

        this.nativeFooter.call(host, factory);
      });
      this.nativeFooter.call(host, () => this.components.footer);
      this.unsubscribe = host.footerDataProvider.onBranchChange(() => {
        this.git.refresh();
        host.ui.requestRender();
      });
      this.mount();
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  get enabled(): boolean {
    return this.active;
  }

  apply(layout: Layout | undefined): void {
    this.saved = layout === undefined ? undefined : structuredClone(layout);
    this.host.ui.requestRender();
  }

  showDraft(layout: Layout | undefined): void {
    if (isDeepStrictEqual(layout, this.draft)) return;
    this.draft = layout === undefined ? undefined : structuredClone(layout);
    this.host.ui.requestRender();
  }

  refreshGitChanges(): void {
    this.git.refresh();
  }

  regionHeight(width: number): number {
    if (!this.active) return 0;
    const { rendered } = this.measure(width);

    return (
      aboveEditorSpacing + regions.reduce((sum, region) => sum + rendered[region].lines.length, 0)
    );
  }

  contributions(): Placement[] {
    this.sync();

    return [...this.registry.values()].map(({ id, region }) => ({ id, region }));
  }

  available(id: string): boolean {
    return this.registry.get(id)?.available ?? false;
  }

  private sync(): void {
    for (const source of this.registry.values()) source.available = false;

    for (const region of nativeRegions) {
      for (const [key, component] of this.native(region).widgets) {
        const id = `widget:${key}`;
        this.registry.set(id, { id, region, component, available: true });
      }
    }

    const entryCount = this.host.session.sessionManager.getEntryCount();

    if (entryCount !== this.entryCount) {
      this.entryCount = entryCount;
      this.git.refresh();
    }

    const fullscreen = this.host.renderer.mode === "fullscreen";
    const contextDisplay = this.verbose.context ? "verbose" : "compact";
    const tokensDisplay = this.verbose.tokens ? "verbose" : "compact";

    for (const [id, value] of builtinText(
      this.host.session,
      this.host.footerDataProvider,
      this.theme(),
      {
        contextDisplay: fullscreen ? contextDisplay : "regular",
        tokensDisplay: fullscreen ? tokensDisplay : "regular",
        git: this.git.current
      }
    ))
      this.setText(id, value);
    for (const [key, value] of this.host.footerDataProvider.getExtensionStatuses())
      this.setText(
        `status:${key}`,
        value
          .replace(/[\r\n\t]/g, " ")
          .replace(/ +/g, " ")
          .trim()
      );

    for (const [id, source] of this.registry)
      if (!source.available) {
        source.component = emptyComponent;
        this.texts.delete(id);
      }
  }

  private setText(id: string, value: string): void {
    const clickable =
      (id === "builtin:context" || id === "builtin:tokens") &&
      this.host.renderer.mode === "fullscreen";
    const key = `${clickable ? "m" : "t"}${value}`;
    const cached = this.texts.get(id);

    if (cached?.key === key) {
      this.registry.set(id, { id, region: "footer", component: cached.component, available: true });

      return;
    }

    let component = textComponent(value);

    if (clickable) {
      const widget = id === "builtin:context" ? "context" : "tokens";
      component = new MouseRegion(component, (event) => {
        if (!this.active || event.button !== "left") return undefined;
        if (event.type === "press") return { handled: true, render: false };
        if (event.type !== "click") return undefined;
        this.verbose[widget] = !this.verbose[widget];
        this.host.ui.requestRender();

        return { handled: true };
      });
    }

    this.texts.set(id, { key, component });
    this.registry.set(id, { id, region: "footer", component, available: true });
  }

  private bindRenderer(): void {
    if (this.renderer === this.host.renderer) return;
    this.rendererHooks.restore();
    this.renderer = this.host.renderer;
    this.invalidateCache();
    const renderer = this.renderer;
    const target: object = renderer;

    if (
      !widgetRendererCompatible(renderer) ||
      !("doRender" in target) ||
      typeof target.doRender !== "function"
    ) {
      this.warn(
        `pi-editor-widgets: renderer contract unavailable; coordinator released. Use Pi ${inspectedPiVersion} and /reload, or disable the extension.`
      );
      this.dispose();

      return;
    }

    const render = target.doRender;
    this.rendererHooks.replace(target, "doRender", () => {
      if (this.active) this.invalidateCache();
      Reflect.apply(render, renderer, []);
    });
    const request = renderer.requestRender.bind(renderer);
    this.rendererHooks.replace(renderer, "requestRender", (...args) => {
      if (this.active) this.invalidateCache();
      request(...args);
    });
  }

  private invalidateCache(): void {
    this.cache = undefined;
    this.measured = undefined;
  }

  private native(region: NativeRegion): {
    container: WidgetHost["widgetContainerAbove"];
    widgets: WidgetHost["extensionWidgetsAbove"];
  } {
    return region === "aboveEditor"
      ? { container: this.host.widgetContainerAbove, widgets: this.host.extensionWidgetsAbove }
      : { container: this.host.widgetContainerBelow, widgets: this.host.extensionWidgetsBelow };
  }

  private mount(): void {
    for (const region of nativeRegions) {
      const { container } = this.native(region);
      container.clear();
      container.addChild(this.components[region]);
    }
  }

  private render(width: number): Record<Region, Rendered> {
    const height = this.host.ui.terminal.rows;
    if (this.cache?.width === width && this.cache.height === height) return this.cache.rendered;
    const measured = this.measure(width);
    const rendered = { ...measured.rendered };
    const editorHeight = Math.max(3, this.host.editorContainer.render(width).length);
    const otherHeight =
      this.host.statusContainer.render(width).length +
      this.host.pendingMessagesContainer.render(width).length;
    let remaining = Math.max(0, height - editorHeight - otherHeight - aboveEditorSpacing - 1);
    const ordered = [...regions].sort(
      (a, b) => rendered[a].lines.length - rendered[b].lines.length
    );

    ordered.forEach((region, index) => {
      const budget = Math.min(
        rendered[region].lines.length,
        Math.floor(remaining / (ordered.length - index))
      );
      rendered[region] = clip(rendered[region], budget, width);
      remaining -= budget;
    });
    this.cache = { width, height, rendered };
    this.frame = rendered;

    return rendered;
  }

  private measure(width: number): NonNullable<WidgetCoordinator["measured"]> {
    if (this.measured?.width === width) return this.measured;
    this.sync();
    const layout = this.layout();
    const sources = new Map(
      [...this.registry].flatMap(([id, source]) =>
        source.available ? [[id, source.component] as const] : []
      )
    );
    const options = { sources, width, separator: this.theme().fg("dim", " • ") };
    const renderers = this.regionRenderers;
    this.measured = {
      width,
      rendered: {
        aboveEditor: renderers.aboveEditor.render(layout.aboveEditor, {
          ...options,
          align: "bottom"
        }),
        belowEditor: renderers.belowEditor.render(layout.belowEditor, options),
        footer: renderers.footer.render(layout.footer, options)
      }
    };

    return this.measured;
  }

  private layout(): Layout {
    const base = this.draft ?? this.saved;
    const placements = [...this.registry.values()];
    const signature = placements.map(({ id, region }) => `${region}\0${id}`).join("\n");
    const resolved = this.resolved;
    if (resolved && resolved.base === base && resolved.signature === signature)
      return resolved.layout;
    const layout = resolveLayout(base, placements);
    this.git.setPlaced(regions.some((region) => layout[region].flat().includes(gitChangesId)));
    this.resolved = { base, signature, layout };

    return layout;
  }

  private regionComponent(region: Region): Component {
    return {
      render: (width) => (this.active ? this.render(width)[region].lines : []),
      invalidate: () => {
        this.invalidateCache();
        for (const source of this.registry.values())
          if (source.available && source.id.startsWith("widget:")) source.component.invalidate();
      },
      handleMouse: (event) => this.mouse(region, event)
    };
  }

  private mouse(region: Region, event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (!this.active) return undefined;
    const cells = this.frame?.[region].cells ?? [];
    const cell = cells.find(
      ({ x, y, width, height }) =>
        event.x >= x && event.x < x + width && event.y >= y && event.y < y + height
    );
    if (!cell) return undefined;
    const source = [...this.registry.values()].find(
      ({ component }) => component === cell.component
    );
    if (
      source?.id.startsWith("widget:") &&
      !nativeRegions.some((region) =>
        [...this.native(region).widgets.values()].includes(cell.component)
      )
    )
      return undefined;
    const result = cell.component.handleMouse?.({
      ...event,
      x: event.x - cell.x,
      y: event.y - cell.y,
      width: cell.renderWidth,
      height: cell.height
    });
    if (!result) return undefined;

    if ("target" in result) {
      if (!result.focus || !cell.component.handleInput) return result;
      const delegated = { ...result, focusTarget: cell.component };

      return delegated;
    }

    if (!result.handled && !result.capture && !result.focus) return result;
    const forwarded = {
      ...result,
      handled: true,
      ...(result.focus ? { focusTarget: cell.component } : {}),
      target: {
        component: cell.component,
        originX: event.screenX - event.x + cell.x,
        originY: event.screenY - event.y + cell.y,
        width: cell.renderWidth,
        height: cell.height
      }
    };

    return forwarded;
  }

  dispose(): void {
    if (!this.active) return;
    this.active = false;
    this.git.dispose();
    this.unsubscribe?.();
    this.hooks.restore();
    this.rendererHooks.restore();
    if (this.host.customFooter === this.components.footer)
      this.nativeFooter.call(this.host, undefined);

    for (const region of nativeRegions) {
      const { container, widgets } = this.native(region);
      const index = container.children.indexOf(this.components[region]);
      if (index < 0) continue;
      const children: Component[] = [...widgets.values()];
      if (region === "aboveEditor") children.unshift(new Spacer(aboveEditorSpacing));
      container.children.splice(index, 1, ...children);
    }

    this.registry.clear();
    this.texts.clear();
    this.resolved = undefined;
    for (const region of regions) this.regionRenderers[region].reset();
    this.invalidateCache();
    this.frame = undefined;
    this.host.ui.requestRender();
  }
}
