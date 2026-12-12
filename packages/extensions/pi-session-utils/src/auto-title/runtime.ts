import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

import { raceWithAbortSignal } from "./abort-race.ts";
import type { TitleSettings } from "./config.ts";
import { generateTitle, TitleError } from "./generate.ts";
import { conversationSource, firstRequestSource } from "./source.ts";

type TitleRun = { signal: AbortSignal; settled: Promise<void> };

export class SessionTitle {
  private controller: AbortController | undefined;
  private attempted: boolean;
  private disposed = false;

  constructor(
    private readonly pi: ExtensionAPI,
    private readonly ctx: ExtensionContext,
    private readonly settings: TitleSettings
  ) {
    this.attempted = Boolean(pi.getSessionName());
  }

  async automatic(run: TitleRun): Promise<void> {
    if (this.disposed || this.attempted || this.pi.getSessionName()) return;
    const source = firstRequestSource(this.messages());
    if (!source) return;
    await this.run(source, false, run);
  }

  async command(args: string): Promise<void> {
    if (this.disposed) return;

    if (args === "clear") {
      this.nameChanged();
      this.pi.setSessionName("");
      this.ctx.ui.notify("Session title cleared.", "info");
    } else if (args === "") {
      await this.run(conversationSource(this.messages()), true);
    } else {
      this.ctx.ui.notify("Usage: /sesh auto-name [clear]", "error");
    }
  }

  nameChanged(): void {
    this.attempted = true;
    this.cancel();
  }

  cancel(): void {
    this.controller?.abort();
    this.controller = undefined;
  }

  dispose(): void {
    this.disposed = true;
    this.cancel();
  }

  private messages() {
    return this.ctx.sessionManager.buildSessionProjection().messages;
  }

  private async run(source: string, manual: boolean, owner?: TitleRun): Promise<void> {
    this.cancel();
    if (source) this.attempted = true;
    const controller = new AbortController();
    this.controller = controller;
    const signal = owner ? AbortSignal.any([controller.signal, owner.signal]) : controller.signal;
    const originalName = this.pi.getSessionName();
    if (manual) this.ctx.ui.notify("Generating session title…", "info");

    try {
      const title = await generateTitle({
        settings: this.settings,
        registry: this.ctx.modelRegistry,
        source,
        signal,
        recordUsage: (record) => {
          if (!this.disposed) this.pi.appendUsage(record);
        }
      });
      if (title && owner) await raceWithAbortSignal(owner.settled, signal);
      if (!title || signal.aborted || this.pi.getSessionName() !== originalName) return;
      this.pi.setSessionName(title);
      if (manual) this.ctx.ui.notify(`Session title: ${title}`, "info");
    } catch (error) {
      if (manual && !signal.aborted)
        this.ctx.ui.notify(
          error instanceof TitleError
            ? error.message
            : "Session title generation failed. Check Pi's provider setup.",
          "warning"
        );
    } finally {
      if (this.controller === controller) this.controller = undefined;
    }
  }
}
