import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { joinInputChain } from "@pi-mono/libs/input-chain";
import { lazyImport } from "@pi-mono/libs/lazy-import";
import { joinLifecycle } from "@pi-mono/libs/lifecycle";

import { copyNative, type CopyText } from "./clipboard.ts";
import { completions } from "./commands.ts";
import { PromptManager } from "./manager.ts";
import { safeErrorMessage, type Repository } from "./model.ts";
import { loadSettings } from "./settings.ts";
import { FileRepository } from "./storage/repository.ts";

const loadBrowser = lazyImport(() => import("./browser.ts"));

export const createPromptManager = (copy: CopyText = copyNative) =>
  function promptManager(pi: ExtensionAPI): void {
    const lifecycle = joinLifecycle(pi, { id: "pi-prompt-manager" });
    const input = joinInputChain(pi, { id: "pi-prompt-manager" });
    let manager: PromptManager | undefined;
    let generation = 0;
    let finishing: Promise<void> = Promise.resolve();

    const revoke = () => {
      generation++;
      const previous = manager;
      manager = undefined;
      if (previous) finishing = Promise.all([finishing, previous.dispose()]).then(() => undefined);
    };

    lifecycle.onSessionShutdown(revoke, () => finishing);
    lifecycle.onSessionStart(async (_event, ctx, arrival) => {
      const activation = generation + 1;
      revoke();
      await finishing;
      if (ctx.mode !== "tui" || activation !== generation) return;
      const agentDir = getAgentDir();
      const { settings, warnings } = loadSettings(agentDir);
      let repository: Repository;

      try {
        repository = await FileRepository.create({
          cwd: ctx.cwd,
          agentDir,
          retention: settings.historyRetention
        });
      } catch (error) {
        const message = safeErrorMessage(error);
        warnings.push(message);
        repository = {
          read: async () => ({ status: "unavailable", message }),
          mutate: async () => ({ status: "failed", message })
        };
      }

      if (activation !== generation) return;
      const current = new PromptManager({
        repository,
        editor: {
          read: () => ctx.ui.getEditorText(),
          write: (text) => ctx.ui.setEditorText(text)
        },
        copy,
        notify: (message, severity) => ctx.ui.notify(message, severity),
        open: async (request) =>
          (await loadBrowser()).openBrowser(ctx.ui, repository, current, request)
      });
      manager = current;
      pi.registerCommand("prompts", {
        description: "Browse private prompt history and saved drafts",
        getArgumentCompletions: completions,
        handler: (args) => current.command(args)
      });

      for (const key of settings.shortcuts.history)
        arrival.claimShortcut(key, {
          description: "Browse prompt history",
          handler: () => current.open("history")
        });
      for (const key of settings.shortcuts.saveDraft)
        arrival.claimShortcut(key, {
          description: "Save exact editor draft",
          handler: () => current.saveEditor()
        });
      for (const warning of warnings) current.notify(`pi-prompt-manager: ${warning}`, "warning");
    });
    input.observe((event, ctx) => {
      if (ctx.mode !== "tui" || event.source !== "interactive") return;
      manager?.capture(event.text);
    });
  };

export default createPromptManager();
