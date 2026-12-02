import { keyText, type AgentSession } from "@earendil-works/pi-coding-agent";
import { OwnedHooks } from "@pi-mono/libs/owned-hooks";

import type { DisplayAction, DisplayMode } from "../contracts.ts";
import type { DisplaySettings } from "../settings.ts";
import { TranscriptMessages } from "../transcript/messages.ts";
import type { DisplaySession } from "../transcript/session.ts";
import { assistantPresentationCompatible, trackThinkingCompletion } from "./assistant.ts";
import type { DisplayCollector, DisplayCollectors } from "./collection.ts";
import {
  hostHook,
  hostHooksCompatible,
  hostMode,
  interactivePrototype,
  modeHooksCompatible,
  rowContractCompatible,
  type Host
} from "./compatibility.ts";
import { displaySettings } from "./configuration.ts";
import { TranscriptRows, type RowFailureStage } from "./rows.ts";

type Binding = {
  host: Host;
  display: DisplaySession;
  collector: DisplayCollector;
  messages: TranscriptMessages;
  rows: TranscriptRows;
  detach: () => void;
};

const nextMode: Record<DisplayMode, DisplayMode> = {
  summary: "compact",
  compact: "verbose",
  verbose: "summary"
};

function summaries(host: Host, rowChrome: boolean): boolean {
  return rowChrome && host.ui.mode === "fullscreen";
}

function cycle(mode: DisplayMode, summarized: boolean): DisplayMode {
  return mode !== "verbose" && !summarized ? "verbose" : nextMode[mode];
}

function shownMode(mode: DisplayMode, summarized: boolean): DisplayMode {
  return mode === "summary" && !summarized ? "compact" : mode;
}

export function installHostIntegration(
  collection: DisplayCollectors,
  action: (action: DisplayAction) => void = () => {}
): (() => void) | undefined {
  const prototype = interactivePrototype();
  prototype[hostHook]?.();
  if (!hostHooksCompatible(prototype)) return undefined;
  const previousLookup = prototype.getRegisteredToolDefinition;
  const hooks = new OwnedHooks();
  const bindings = new Set<Binding>();
  const hosts = new WeakMap<Host, Binding>();
  const sessions = new WeakMap<AgentSession, Binding>();
  const hostRows = new WeakMap<Host, TranscriptRows>();
  const originalToggle = prototype.toggleToolOutputExpansion;
  const originalSetExpanded = prototype.setToolsExpanded;
  const modeHooks = modeHooksCompatible(prototype);
  const rowChrome = rowContractCompatible();
  const assistantPresentation = assistantPresentationCompatible();
  let active = true;

  function rowsFor(host: Host): TranscriptRows {
    let rows = hostRows.get(host);
    if (!rows) hostRows.set(host, (rows = new TranscriptRows(host)));

    return rows;
  }

  function rowFailure(stage: RowFailureStage): void {
    collection.warning(
      stage === "bind"
        ? "row hooks unavailable; affected rows stand alone, outside groups and summaries."
        : "row cleanup failed; affected rows may show display styling until Pi redraws them."
    );
  }

  function release(binding: Binding): void {
    binding.rows.release();
    binding.detach();
    bindings.delete(binding);
    hosts.delete(binding.host);
    sessions.delete(binding.host.session);
  }

  function ensure(host: Host, reset = false): Binding | undefined {
    if (!active) return undefined;
    let binding = hosts.get(host);
    const collector = collection.get(host.session);

    if (
      binding &&
      (reset || sessions.get(host.session) !== binding || binding.collector !== collector)
    ) {
      release(binding);
      binding = undefined;
    }

    if (binding) {
      if (!modeHooks) syncFallbackMode(binding);

      return binding;
    }

    if (!collector) return;
    const configuration = collector.settings;

    if (!modeHooks && configuration.valid) {
      const expand = keyText("app.tools.expand");
      collection.warning(
        expand
          ? `mode cycling unavailable; ${expand} toggles collapsed ↔ verbose.`
          : "mode cycling unavailable; app.tools.expand has no key."
      );
    }

    if (!rowChrome && configuration.valid)
      collection.warning(
        "row contract unavailable; summaries, card actions, and click modifiers disabled."
      );

    if (!assistantPresentation && configuration.valid)
      collection.warning(
        "assistant presentation unavailable; prose markers and early thinking hiding disabled."
      );

    const display = reset ? collector.reconstruct() : collector.display;
    display.coordinator.setMode(initialMode(host, configuration));
    display.coordinator.setSummaries(summaries(host, rowChrome));
    const rows = rowsFor(host);
    rows.attach(display.coordinator, {
      styleAssistant: configuration.valid,
      chrome: rowChrome,
      action,
      failed: rowFailure,
      ...(modeHooks ? {} : { syncMode: () => syncFallbackMode(current) })
    });
    const current: Binding = {
      host,
      display,
      collector,
      messages: new TranscriptMessages(configuration.valid && rowChrome),
      rows,
      detach: collector.attach(() => host.toolOutputExpanded)
    };
    hosts.set(host, current);
    sessions.set(host.session, current);
    bindings.add(current);

    return current;
  }

  function syncFallbackMode({ host, display, collector }: Binding): void {
    display.coordinator.setMode(
      host.toolOutputExpanded ? "verbose" : collector.settings.collapsedMode
    );
  }

  function initialMode(host: Host, configuration: DisplaySettings): DisplayMode {
    const collapsed = configuration.collapsedMode;
    if (host.toolOutputExpanded) return "verbose";
    if (!modeHooks || !configuration.valid) return collapsed;
    const stored = host[hostMode];
    if (stored === "summary" || stored === "compact") return stored;

    if (stored === undefined && host.getStartupExpansionState?.call(host)) {
      host.toolOutputExpanded = true;

      return "verbose";
    }

    return collapsed;
  }

  function transition(host: Host, binding: Binding, mode: DisplayMode): void {
    const coordinator = binding.display.coordinator;
    const current = coordinator.mode;
    if (current === mode || !originalSetExpanded) return;

    if (mode === "verbose") {
      coordinator.setMode(mode);
      originalSetExpanded.call(host, true);
    } else if (current === "verbose") {
      originalSetExpanded.call(host, false);
      coordinator.setMode(mode);
    } else coordinator.setMode(mode);

    host[hostMode] = mode;
    host.showStatus?.(`Tool output: ${shownMode(mode, summaries(host, rowChrome))}`);
  }

  const lookup: Host["getRegisteredToolDefinition"] = function (this: Host, name) {
    const definition = previousLookup.call(this, name);
    if (!active) return definition;

    try {
      if (!collection.owns(this.session)) return definition;
      const binding = hosts.get(this);
      const configuration = binding?.collector.settings ?? displaySettings(this.session);
      const selected = binding
        ? binding.display.selectAdapter(name)
        : collection.tools(this.session, configuration).adapter(name);
      if (!selected) return definition;

      return rowsFor(this).definition(definition, name, selected, {
        showParameters: configuration.showParameters,
        onFailure: (failed) => collection.failure(failed)
      });
    } catch {
      return definition;
    }
  };

  function observeInsertion<Args extends unknown[], Result>(
    insert: (this: Host, ...args: Args) => Result
  ) {
    return function (this: Host, ...args: Args): Result {
      return rowsFor(this).insert(() => insert.apply(this, args));
    };
  }

  const dispose = () => {
    if (!active) return;
    active = false;
    for (const binding of bindings) release(binding);
    hooks.restore();
    if (prototype[hostHook] === dispose) delete prototype[hostHook];
  };

  try {
    hooks.replace(prototype, "getRegisteredToolDefinition", lookup);

    for (const key of [
      "maybeShowThinkingDropNotice",
      "addCacheMissNotice",
      "addCacheWarmingUsage",
      "addCustomEntryToChat"
    ] as const)
      hooks.replace(prototype, key, observeInsertion(prototype[key]));

    hooks.replace(
      prototype,
      "showExtensionNotify",
      observeInsertion(prototype.showExtensionNotify)
    );

    if (modeHooks && originalToggle && originalSetExpanded) {
      hooks.replace(prototype, "toggleToolOutputExpansion", function (this: Host) {
        const binding = hosts.get(this);
        if (!binding?.collector.settings.valid) return originalToggle.call(this);
        transition(
          this,
          binding,
          cycle(binding.display.coordinator.mode, summaries(this, rowChrome))
        );
      });
      hooks.replace(prototype, "setToolsExpanded", function (this: Host, expanded: boolean) {
        const binding = hosts.get(this);
        if (!binding?.collector.settings.valid) return originalSetExpanded.call(this, expanded);
        const mode = binding.display.coordinator.mode;
        if (expanded) transition(this, binding, "verbose");
        else if (mode === "verbose")
          transition(this, binding, binding.collector.settings.collapsedMode);
      });
    }

    const switchMode = prototype.switchTuiMode;
    hooks.replace(prototype, "switchTuiMode", function (this: Host, ...args: unknown[]) {
      const result = switchMode.apply(this, args);
      hosts.get(this)?.display.coordinator.setSummaries(summaries(this, rowChrome));

      return result;
    });

    const thinkingVisibility = prototype.updateThinkingBlockVisibility;
    hooks.replace(prototype, "updateThinkingBlockVisibility", function (this: Host) {
      const binding = hosts.get(this);
      if (binding) return binding.display.coordinator.batch(() => thinkingVisibility.call(this));

      return thinkingVisibility.call(this);
    });

    const addMessage = prototype.addMessageToChat;
    hooks.replace(prototype, "addMessageToChat", function (this: Host, value, options) {
      return rowsFor(this).addMessage(value, () => addMessage.call(this, value, options));
    });
    const reconstruct = prototype.renderSessionItems;
    const handle = prototype.handleEvent;
    hooks.replace(prototype, "renderSessionItems", function (this: Host, items, ...rest) {
      const binding = ensure(this, this.chatContainer.children.length === 0);
      if (!binding) return reconstruct.call(this, items, ...rest);
      const result = binding.display.reconstruct(() => {
        for (const item of items)
          binding.display.message(binding.messages.read(item), "historical");

        return reconstruct.call(this, items, ...rest);
      });

      binding.rows.bind();

      return result;
    });
    hooks.replace(prototype, "handleEvent", async function (this: Host, event) {
      const binding = ensure(this);

      if (binding) {
        if (event.type === "message_update")
          trackThinkingCompletion(this.streamingComponent, event.assistantMessageEvent);
        binding.collector.event(event);
      }

      await rowsFor(this).handleEvent(event.type, () => handle.call(this, event));
    });
    prototype[hostHook] = dispose;

    return dispose;
  } catch {
    dispose();

    return undefined;
  }
}
