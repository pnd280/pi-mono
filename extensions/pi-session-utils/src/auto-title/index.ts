import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { LifecycleParticipant } from "@pi-mono/libs/lifecycle";

import type { Naming } from "../commands.ts";
import { loadTitleConfig } from "./config.ts";
import { SessionTitle } from "./runtime.ts";

export function registerAutoTitle(pi: ExtensionAPI, lifecycle: LifecycleParticipant): Naming {
  let title: SessionTitle | undefined;
  let run: { controller: AbortController; settled: PromiseWithResolvers<void> } | undefined;
  let delivered = false;
  let autoTitle = false;

  pi.on("session_start", (_event, ctx) => {
    title?.dispose();
    run = undefined;
    const settings = loadTitleConfig(ctx.cwd, { projectTrusted: ctx.isProjectTrusted() });
    autoTitle = settings.autoTitle;
    title = new SessionTitle({
      getSessionName: () => pi.getSessionName(),
      setSessionName: (name) => pi.setSessionName(name),
      appendUsage: (record) => pi.appendUsage(record),
      getContext: () => ctx.sessionManager.buildSessionProjection().messages,
      settings,
      registry: ctx.modelRegistry,
      notify: (message, type) => {
        if (ctx.hasUI) ctx.ui.notify(message, type);
      }
    });
  });
  pi.on("message_start", (event) => {
    if (event.message.role === "user") delivered = true;
  });
  pi.on("context", (_event, ctx) => {
    if (!delivered) return;
    delivered = false;
    if (!autoTitle || !ctx.sessionManager.getSessionFile()) return;
    run ??= { controller: new AbortController(), settled: Promise.withResolvers() };
    const { signal } = run.controller;
    void title?.automatic({
      signal: ctx.signal ? AbortSignal.any([ctx.signal, signal]) : signal,
      settled: run.settled.promise
    });
  });
  pi.on("agent_settled", (event) => {
    if (event.aborted) run?.controller.abort();
    run?.settled.resolve();
    run = undefined;
  });
  pi.on("session_info_changed", () => title?.nameChanged());
  pi.on("session_tree", () => title?.cancel());
  lifecycle.onSessionShutdown(() => title?.dispose());

  return {
    command: async (args) => {
      await title?.command(args);
    },
    cancel: () => title?.cancel()
  };
}
