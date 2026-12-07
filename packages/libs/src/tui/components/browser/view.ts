import type { Theme } from "@earendil-works/pi-coding-agent";
import {
  Input,
  truncateToWidth,
  wrapTextWithAnsi,
  type Component,
  type Focusable,
  type TUI
} from "@earendil-works/pi-tui";

import { TimedConfirmation } from "../../../timed-confirmation/index.ts";
import { requireCancelKey, type KeybindingSource } from "../../keybindings/index.ts";
import { displayText } from "../../terminal-text/index.ts";
import { wrapRows } from "../../text-budget/index.ts";
import { renderHintFooter } from "../hint-footer/index.ts";
import { renderOverflowBorder, ScrollableTextPreview } from "../text-preview/index.ts";
import { renderWindowedList } from "../windowed-list/index.ts";
import { BrowserControls, type BrowserAction } from "./controls.ts";
import { browserLayout } from "./layout.ts";
import type { BrowserOptions, BrowserSection, BrowserSnapshot } from "./types.ts";

type BrowserEnvironment = {
  tui: Pick<TUI, "requestRender"> & { terminal: Pick<TUI["terminal"], "rows"> };
  theme: Pick<Theme, "fg" | "bold">;
  keys: KeybindingSource;
  close(this: void): void;
  onError(this: void, error: unknown): void;
};

type FooterMessage = { text: string; color: "dim" | "warning" };

type ViewState = { query: string; selected: string | undefined };

const searchNoticeDelayMs = 200;

const navigationActions: ReadonlySet<BrowserAction> = new Set(["up", "down", "pageUp", "pageDown"]);

const searchQuery = (text: string) => text.replace(/\s+/gu, " ");

export class Browser<Item> implements Component, Focusable {
  private section: BrowserSection<Item>;
  private status: "loading" | "ready" | "unavailable" = "loading";
  private error = "";
  private snapshot: BrowserSnapshot<Item> | undefined;
  private results: Item[] = [];
  private preview = false;
  private previewScroll = 0;
  private pendingAction: "delete" | "confirm" | "alternate" | undefined;
  private closed = false;
  private searching = false;
  private searchNotice = false;
  private searchGeneration = 0;
  private searchClosed = false;
  private confirmation: TimedConfirmation<Item>;
  private activation = new AbortController();
  private readonly views = new Map<string, ViewState>();
  private searchNoticeTimer: ReturnType<typeof setTimeout> | undefined;
  private settled = false;
  private readonly input = new Input();
  private readonly controls: BrowserControls;
  private readonly textPreview: ScrollableTextPreview;
  private width = 0;
  private height = 0;
  private pageSize = 5;
  private detailLayout: { text: string; width: number; rows: string[] } | undefined;

  constructor(
    readonly options: BrowserOptions<Item>,
    private readonly environment: BrowserEnvironment
  ) {
    this.controls = new BrowserControls(environment.keys);
    requireCancelKey(this.controls.label("cancel"), "Browser", "tui.input.copy");
    for (const section of options.sections)
      this.views.set(section.id, { query: section.initialQuery ?? "", selected: undefined });

    this.section = this.findSection(options.initialSection);
    this.confirmation = this.createConfirmation();
    this.input.setValue(this.query);
    this.textPreview = new ScrollableTextPreview({
      changed: () => environment.tui.requestRender(),
      current: () => !this.closed
    });
  }

  get focused() {
    return this.input.focused;
  }
  set focused(value: boolean) {
    this.input.focused = value;
  }

  private changed() {
    if (searchQuery(displayText(this.input.getValue())) !== this.query)
      this.input.setValue(this.query);
    this.environment.tui.requestRender();
  }

  private findSection(id: string) {
    const section = this.options.sections.find((candidate) => candidate.id === id);
    if (!section) throw new Error("Browser section does not exist.");

    return section;
  }

  private createConfirmation() {
    return new TimedConfirmation<Item>({
      durationMs: this.section.remove?.durationMs ?? 1500,
      expired: () => this.changed()
    });
  }

  private get state() {
    const state = this.views.get(this.section.id);
    if (!state) throw new Error("Browser section state does not exist.");

    return state;
  }

  private get busy() {
    return this.pendingAction !== undefined;
  }
  private get query() {
    return this.state.query;
  }
  private get selected() {
    if (this.searchNotice) return undefined;

    return this.results.find((item) => this.options.key(item) === this.state.selected);
  }
  private get selectedIndex() {
    const selected = this.selected;

    return selected === undefined ? -1 : this.results.indexOf(selected);
  }
  private get canReturnToList() {
    return this.preview && this.status === "ready" && !this.busy && !this.options.inspection;
  }

  async activate(id = this.section.id): Promise<void> {
    const section = this.findSection(id);
    this.activation.abort();
    const activation = new AbortController();
    this.activation = activation;
    this.cancelSearch();
    this.hideSearchNotice();
    this.settled = false;
    this.confirmation.dispose();
    this.section = section;
    this.confirmation = this.createConfirmation();
    this.previewScroll = 0;
    this.status = "loading";
    this.snapshot = undefined;
    this.results = [];
    this.changed();

    try {
      const snapshot = await section.load(activation.signal);
      if (activation.signal.aborted) return;
      this.snapshot = snapshot;
      this.status = "ready";
      const inspection = this.options.inspection;

      if (inspection) {
        const item = snapshot.items[inspection.index - 1];

        if (item === undefined) {
          this.preview = false;
          this.status = "unavailable";
          this.error = inspection.missingMessage;
        } else {
          this.results = [item];
          this.state.selected = this.options.key(item);
          this.preview = true;
        }

        this.changed();
      } else await this.filter();
    } catch (error) {
      if (activation.signal.aborted) return;
      this.preview = false;
      this.status = "unavailable";
      this.error = error instanceof Error ? error.message : "Could not load items.";
      this.changed();
    }
  }

  private showSearchNotice(delayed: boolean) {
    if (!delayed) this.searchNotice = true;
    else if (!this.searchNotice)
      this.searchNoticeTimer ??= setTimeout(() => {
        this.searchNoticeTimer = undefined;
        this.searchNotice = true;
        this.changed();
      }, searchNoticeDelayMs);
  }

  private hideSearchNotice() {
    clearTimeout(this.searchNoticeTimer);
    this.searchNoticeTimer = undefined;
    this.searchNotice = false;
  }

  private cancelSearch() {
    this.searchGeneration++;
    const wasRunning = this.searching;
    this.searching = false;
    if (wasRunning && !this.searchClosed) this.changed();
  }

  private async filter(options: { nearby?: number; edited?: boolean } = {}): Promise<void> {
    await this.search(options);
  }

  private async search({ nearby = 0, edited = false }): Promise<void> {
    const state = this.state;
    this.showSearchNotice(edited && this.settled);
    const generation = ++this.searchGeneration;
    const current = () => !this.searchClosed && generation === this.searchGeneration;
    this.searching = true;
    this.changed();

    try {
      const results = await this.options.search(this.snapshot?.items ?? [], state.query, current);

      if (current()) {
        this.hideSearchNotice();
        this.settled = true;
        this.results = results;

        if (this.snapshot) {
          this.status = "ready";
          this.error = "";
        }

        if (edited || !results.some((item) => this.options.key(item) === state.selected)) {
          const selected = results[Math.min(nearby, results.length - 1)];
          state.selected = selected === undefined ? undefined : this.options.key(selected);
        }

        if (!results.length) this.preview = false;
      }
    } catch (error) {
      if (current()) {
        this.hideSearchNotice();
        this.settled = false;
        this.results = [];
        state.selected = undefined;
        this.preview = false;

        if (this.snapshot) {
          this.status = "unavailable";
          this.error = "Could not search items.";
        }

        this.changed();
        this.reportError(error);
      }
    } finally {
      if (current()) {
        this.searching = false;
        this.changed();
      }
    }
  }

  private setQuery(query: string): void {
    this.cancelConfirmation();
    this.state.query = query;
    void this.filter({ edited: true });
  }

  private cancelConfirmation(): void {
    this.confirmation.cancel();
  }

  private close(): void {
    if (this.closed) return;
    this.closed = true;
    this.activation.abort();
    this.searchClosed = true;
    this.cancelSearch();
    this.hideSearchNotice();
    this.confirmation.dispose();
    const { close } = this.environment;
    close();
  }

  private reportError(error: unknown) {
    if (this.closed) return;
    const { onError } = this.environment;
    onError(error);
  }

  private navigate(action: BrowserAction, pageSize: number) {
    let delta = pageSize;
    if (action === "up") delta = -1;
    else if (action === "down") delta = 1;
    else if (action === "pageUp") delta = -pageSize;

    if (this.preview) this.previewScroll = Math.max(0, this.previewScroll + delta);
    else {
      const index = Math.max(0, Math.min(this.results.length - 1, this.selectedIndex + delta));
      const selected = this.results[index];
      this.state.selected = selected === undefined ? undefined : this.options.key(selected);
    }
  }

  private confirmDeletion(): void {
    const target = this.selected;
    const removal = this.section.remove;
    if (target === undefined || !removal?.enabled(target)) return;
    if (this.confirmation.confirm(target)) void this.delete(target);
  }

  private async delete(target: Item): Promise<void> {
    this.pendingAction = "delete";
    const nearby = this.selectedIndex;
    this.changed();

    try {
      const snapshot = await this.section.remove?.run(target, this.activation.signal);
      if (this.closed) return;

      if (snapshot) {
        this.preview = false;
        this.previewScroll = 0;
        this.snapshot = snapshot;
        await this.filter({ nearby });
      }
    } catch (error) {
      this.reportError(error);
    } finally {
      this.pendingAction = undefined;
      if (!this.closed) this.changed();
    }
  }

  private async copy(item: Item): Promise<void> {
    try {
      await this.section.copy?.(item);
    } catch (error) {
      this.reportError(error);
    }
  }

  private select(kind: "confirm" | "alternate", item: Item) {
    const action = this.section[kind];
    if (!action) return;

    try {
      const result = action.run(item);

      if (typeof result === "boolean") {
        if (result) this.close();
      } else {
        this.pendingAction = kind;
        void result
          .then((close) => {
            if (!this.closed && close) this.close();
          })
          .catch((error: unknown) => this.reportError(error))
          .finally(() => {
            this.pendingAction = undefined;
            if (!this.closed) this.changed();
          });
      }
    } catch (error) {
      this.reportError(error);
    }
  }

  private action(action: BrowserAction, pageSize: number): void {
    if (action !== "delete") this.cancelConfirmation();
    if (action === "cancel") {
      if (this.canReturnToList) {
        this.preview = false;
        this.previewScroll = 0;
      } else this.close();
    } else if (!this.busy) this.perform(action, pageSize);
    if (!this.closed) this.changed();
  }

  private perform(action: BrowserAction, pageSize: number) {
    if (this.options.inspection && action === "confirm") {
      this.close();

      return;
    }

    if ((action === "switch" || action === "switchBack") && !this.options.inspection) {
      const sections = this.options.sections;
      const step = action === "switch" ? 1 : sections.length - 1;
      const next = sections[(sections.indexOf(this.section) + step) % sections.length];
      if (next && next !== this.section) void this.activate(next.id);

      return;
    }

    if (this.status !== "ready" || this.searching) return;

    if (navigationActions.has(action)) {
      this.navigate(action, pageSize);

      return;
    }

    const target = this.selected;
    if (target === undefined) return;

    if (action === "copy") {
      void this.copy(target);

      return;
    }

    if (this.options.inspection) return;

    switch (action) {
      case "confirm":
      case "alternate":
        this.select(action, target);
        break;
      case "preview":
        if (!this.options.preview) break;
        this.preview = true;
        this.previewScroll = 0;
        break;
      case "delete":
        this.confirmDeletion();
        break;
    }
  }

  invalidate(): void {
    this.input.invalidate();
    this.cancelConfirmation();
  }

  private isClosed() {
    return this.closed;
  }

  ownsFullscreenInput(data: string): boolean {
    const action = this.controls.browserAction(data);

    return !this.closed && action !== "search" && action !== "ignore";
  }

  handleInput(data: string): void {
    const action = this.controls.browserAction(data);
    if (action === "ignore" || this.closed) return;

    if (this.width < 40 || this.height < 10) {
      if (action === "cancel") this.close();

      return;
    }

    this.action(action, this.pageSize);

    if (
      action === "search" &&
      !this.isClosed() &&
      !this.busy &&
      !this.preview &&
      !this.options.inspection
    ) {
      this.input.handleInput(data);
      const value = this.input.getValue();
      const text = displayText(value);
      if (text !== value) this.input.setValue(text);
      const query = searchQuery(text);
      if (query !== this.query) this.setQuery(query);
    }

    this.environment.tui.requestRender();
  }

  dispose(): void {
    this.close();
    this.textPreview.dispose();
  }

  private footer(
    width: number,
    compact: boolean,
    message: FooterMessage | undefined,
    maxRows: number
  ): string[] {
    const { theme } = this.environment;
    const hints = this.busy
      ? [this.controls.hint("cancel", "close"), message?.text ?? "Working…"]
      : this.hints(compact);

    return renderHintFooter({
      width,
      maxRows,
      hints: hints.map(displayText),
      padding: compact ? "" : "  ",
      separator: " · ",
      style: (text) => theme.fg("dim", text),
      ...(message && !this.busy
        ? {
            message: {
              text: displayText(message.text),
              style: (text: string) => theme.fg(message.color, text),
              overflowText: displayText(message.text)
            }
          }
        : {})
    });
  }

  private hints(compact: boolean): string[] {
    const inspection = this.options.inspection !== undefined;
    const selected = this.status === "ready" ? this.selected : undefined;
    const hints: string[] = [];
    if (inspection) hints.push(this.controls.hint("confirm", "close"));
    else if (selected !== undefined && this.section.confirm)
      hints.push(this.controls.hint("confirm", this.section.confirm.label));
    if (selected !== undefined && this.section.copy) hints.push(this.controls.hint("copy", "copy"));
    if (selected !== undefined)
      hints.unshift(
        ...this.controls.navigationHints("up", "down", this.preview ? "scroll" : "navigate")
      );
    if (!compact && !this.preview && !inspection) hints.unshift("Type to search");
    hints.unshift(this.controls.hint("cancel", this.canReturnToList ? "back" : "close"));

    return inspection ? hints : [...hints, ...this.secondaryHints()];
  }

  private secondaryHints(): string[] {
    const hints: string[] = [];
    if (this.options.sections.length > 1)
      hints.push(
        this.controls.hint(this.controls.label("switch") ? "switch" : "switchBack", "view")
      );
    const selected = this.selected;
    if (this.status !== "ready" || selected === undefined) return hints;
    if (!this.preview && this.options.preview) hints.push(this.controls.hint("preview", "preview"));
    if (this.section.remove?.enabled(selected))
      hints.push(this.controls.hint("delete", this.section.remove.label));
    if (this.section.alternate)
      hints.push(this.controls.hint("alternate", this.section.alternate.label));

    return hints;
  }

  private heading(compact: boolean): string {
    const { theme } = this.environment;

    if (this.options.inspection) {
      const title = displayText(this.options.inspection.title);

      return compact
        ? theme.fg("accent", ` ${title} `)
        : `  ${theme.bold(theme.fg("accent", title))}`;
    }

    const tabs = this.options.sections
      .map((section) => {
        const label = displayText(section.label);

        return this.section === section
          ? theme.fg("accent", `[${label}]`)
          : theme.fg("muted", label);
      })
      .join(theme.fg("muted", " | "));

    return compact ? ` ${tabs} ` : theme.fg("muted", "View: ") + tabs;
  }

  render(width: number): string[] {
    if (this.closed) return [];
    const height = this.environment.tui.terminal.rows;

    if (this.width !== width || this.height !== height) {
      this.width = width;
      this.height = height;
      this.cancelConfirmation();
    }

    const { theme } = this.environment;
    const contentHeight = browserLayout(height).height;
    const crop = (line: string) => truncateToWidth(line, Math.max(0, width));

    if (width < 40 || height < 10) {
      return [
        crop("Resize to at least 40 columns × 10 rows."),
        crop(this.controls.hint("cancel", "close"))
      ].slice(0, contentHeight);
    }

    const compact = contentHeight < 15 || width < 60;
    const status = this.snapshot?.message;
    const heading = this.heading(compact);
    const message = this.footerMessage();
    const lines = compact ? [""] : ["", heading];

    if (!this.preview && !this.options.inspection) {
      const inputLines = this.input.render(width);
      lines.push(...(compact ? inputLines : ["", ...inputLines, ""]));
    }

    if (status) lines.push(theme.fg("muted", `  ${displayText(status)}`));
    const footer = this.footer(width, compact, message, contentHeight - lines.length - 2);
    const available = Math.max(
      1,
      contentHeight - lines.length - footer.length - 1 - (compact ? 0 : 1)
    );
    const { above = 0, below = 0 } = this.renderContent(lines, width, available) ?? {};
    const color = (text: string) => theme.fg("border", text);
    lines[0] = renderOverflowBorder(width, {
      color,
      direction: "↑",
      hidden: above,
      prefix: compact ? heading : ""
    });
    if (!compact) lines.push("");

    return [
      ...lines,
      ...footer,
      renderOverflowBorder(width, { color, direction: "↓", hidden: below })
    ].map(crop);
  }

  private renderContent(lines: string[], width: number, available: number) {
    const { theme } = this.environment;
    const selected = this.selected;
    if (this.status === "loading") lines.push(theme.fg("dim", "  Loading collection…"));
    else if (this.searchNotice) lines.push(theme.fg("dim", "  Searching collection…"));
    else if (this.status === "unavailable")
      lines.push(
        ...wrapTextWithAnsi(`Unavailable: ${displayText(this.error)}`, width - 4)
          .slice(0, available)
          .map((line) => theme.fg("error", `  ${line}`))
      );
    else if (this.preview && selected !== undefined && this.options.preview)
      return this.renderPreview(this.options.preview(selected), lines, width, available);
    else this.renderResults(lines, width, available);
  }

  private footerMessage(): FooterMessage | undefined {
    if (this.busy)
      return {
        text:
          this.pendingAction === "delete"
            ? (this.section.remove?.pending ?? "Deleting…")
            : "Working…",
        color: "dim"
      };
    if (this.confirmation.armed && this.section.remove)
      return { text: this.section.remove.confirmation, color: "warning" };

    return undefined;
  }

  private renderPreview(
    content: { text: string; metadata?: string },
    lines: string[],
    width: number,
    available: number
  ) {
    const { theme } = this.environment;
    const metadataRows = content.metadata === undefined ? 0 : 2;
    this.pageSize = Math.max(1, available - metadataRows);
    const preview = this.textPreview.render(
      content.text,
      width - 4,
      this.pageSize,
      this.previewScroll
    );

    if (content.metadata !== undefined) {
      if (available > 1) lines.push(theme.fg("dim", `  ${displayText(content.metadata)}`));
      if (available > 2) lines.push("");
    }

    if (this.textPreview.loading) {
      lines.push(theme.fg("dim", "  Preparing full preview…"));

      return;
    }

    this.previewScroll = this.textPreview.scroll;
    lines.push(...preview.map((line) => `  ${line}`));

    return this.textPreview.overflow;
  }

  private renderResults(lines: string[], width: number, available: number) {
    const { theme } = this.environment;

    if (!this.results.length) {
      lines.push(
        theme.fg(
          "dim",
          (this.snapshot?.items.length ?? 0) > 0 ? "  No search matches." : "  Collection is empty."
        )
      );

      return;
    }

    const selected = this.selected;
    const details =
      this.options.details && selected !== undefined
        ? this.detailRows(this.options.details(selected), width - 4)
        : [];
    const half = Math.floor(available / 2);
    const space =
      available - (details.length > 0 && half >= 2 ? Math.min(details.length + 1, half) : 0);
    const selectedIndex = this.selectedIndex;
    const resultRows = Math.min(10, Math.max(1, space - (this.results.length > space ? 1 : 0)));
    this.pageSize = resultRows;
    const { lines: rows } = renderWindowedList({
      items: this.results,
      selectedIndex,
      width,
      maxRows: resultRows,
      theme,
      chrome: "dim",
      format: (items) => this.options.format(items, theme)
    });
    if (this.results.length > resultRows)
      rows.push(theme.fg("dim", `  (${selectedIndex + 1}/${this.results.length})`));
    const shown = rows.slice(0, space);
    lines.push(...shown);

    const room = available - shown.length - 1;
    if (!details.length || room < 1) return;
    const cut = details.length > room;
    lines.push("", ...details.slice(0, cut ? room - 1 : room).map((row) => `  ${row}`));
    if (cut) lines.push(theme.fg("dim", "  …"));
  }

  private detailRows(text: string, width: number): string[] {
    if (this.detailLayout?.text !== text || this.detailLayout.width !== width)
      this.detailLayout = { text, width, rows: wrapRows(text, width) };

    return this.detailLayout.rows;
  }
}
