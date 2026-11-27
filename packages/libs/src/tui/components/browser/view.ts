import type { Theme } from "@earendil-works/pi-coding-agent";
import {
  Input,
  truncateToWidth,
  wrapTextWithAnsi,
  type Component,
  type Focusable,
  type TUI
} from "@earendil-works/pi-tui";

import { requireCancelKey, type KeybindingSource } from "../../keybindings/index.ts";
import { displayText } from "../../terminal-text/index.ts";
import { wrapRows } from "../../text-budget/index.ts";
import { renderHintFooter } from "../hint-footer/index.ts";
import { renderOverflowBorder, ScrollableTextPreview } from "../text-preview/index.ts";
import { renderWindowedList } from "../windowed-list/index.ts";
import { BrowserController } from "./controller.ts";
import { BrowserControls } from "./controls.ts";
import { browserLayout } from "./layout.ts";
import type { BrowserOptions } from "./types.ts";

type BrowserEnvironment = {
  tui: Pick<TUI, "requestRender"> & { terminal: Pick<TUI["terminal"], "rows"> };
  theme: Pick<Theme, "fg" | "bold">;
  keys: KeybindingSource;
  close(this: void): void;
  onError(this: void, error: unknown): void;
};

type FooterMessage = { text: string; color: "dim" | "warning" };

export class Browser<Item> implements Component, Focusable {
  private readonly controller: BrowserController<Item>;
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
    this.controller = new BrowserController(options, {
      changed: () => environment.tui.requestRender(),
      close: environment.close,
      onError: environment.onError
    });
    this.textPreview = new ScrollableTextPreview({
      changed: () => environment.tui.requestRender(),
      current: () => !this.controller.closed
    });
  }

  get focused() {
    return this.input.focused;
  }
  set focused(value: boolean) {
    this.input.focused = value;
  }

  activate(): Promise<void> {
    return this.controller.activate();
  }

  invalidate(): void {
    this.input.invalidate();
    this.controller.cancelConfirmation();
  }

  /** A method call, so that TypeScript does not narrow `closed` across actions that close. */
  private isClosed() {
    return this.controller.closed;
  }

  ownsFullscreenInput(data: string): boolean {
    const action = this.controls.actionFor(data);

    return !this.controller.closed && action !== "search" && action !== "ignore";
  }

  handleInput(data: string): void {
    const action = this.controls.actionFor(data);
    if (action === "ignore" || this.controller.closed) return;

    if (this.width < 40 || this.height < 10) {
      if (action === "cancel") this.controller.close();

      return;
    }

    this.controller.action(action, this.pageSize);

    if (
      action === "search" &&
      !this.isClosed() &&
      !this.controller.busy &&
      !this.controller.preview &&
      !this.options.inspection
    ) {
      // A section switch earlier in the same input batch has not rendered yet.
      if (this.input.getValue() !== this.controller.query)
        this.input.setValue(this.controller.query);
      this.input.handleInput(data);
      const query = displayText(this.input.getValue()).replace(/\s+/gu, " ");
      if (query !== this.input.getValue()) this.input.setValue(query);
      if (query !== this.controller.query) this.controller.setQuery(query);
    }

    this.environment.tui.requestRender();
  }

  dispose(): void {
    this.controller.close();
    this.textPreview.dispose();
  }

  private footer({
    width,
    compact,
    message,
    maxRows
  }: {
    width: number;
    compact: boolean;
    message: FooterMessage | undefined;
    maxRows: number;
  }): string[] {
    const state = this.controller;
    const { theme } = this.environment;
    const inspection = this.options.inspection !== undefined;
    const padding = compact ? "" : "  ";
    if (state.busy)
      return renderHintFooter({
        width,
        maxRows,
        hints: [this.controls.hint("cancel", "close"), message?.text ?? "Working…"].map(
          displayText
        ),
        padding,
        separator: " · ",
        style: (text) => theme.fg("dim", text)
      });

    const hasSelection = this.resultActionsReady() && state.selected !== undefined;
    const primary: string[] = [];
    if (inspection) primary.push(this.controls.hint("confirm", "close"));
    else if (hasSelection && state.section.confirm)
      primary.push(this.controls.hint("confirm", state.section.confirm.label));
    if (hasSelection && state.section.copy) primary.push(this.controls.hint("copy", "copy"));

    if (hasSelection)
      primary.unshift(...this.controls.navigationHints(state.preview ? "scroll" : "navigate"));
    if (!compact && !state.preview && !inspection) primary.unshift("Type to search");

    primary.unshift(this.controls.hint("cancel", state.canReturnToList ? "back" : "close"));
    const messageText = message && displayText(message.text);

    return renderHintFooter({
      width,
      maxRows,
      hints: [...primary, ...this.secondaryHints()].map(displayText),
      padding,
      separator: " · ",
      style: (text) => theme.fg("dim", text),
      ...(message && messageText !== undefined
        ? {
            message: {
              text: messageText,
              style: (text: string) => theme.fg(message.color, text),
              overflowText: messageText
            }
          }
        : {})
    });
  }

  /** Matches the controller, which rejects result actions while a search is pending. */
  private resultActionsReady(): boolean {
    return this.controller.status === "ready" && !this.controller.searching;
  }

  private secondaryHints(): string[] {
    const state = this.controller;
    if (this.options.inspection) return [];
    const hints: string[] = [];
    if (this.options.sections.length > 1)
      hints.push(
        this.controls.hint(this.controls.label("switch") ? "switch" : "switchBack", "view")
      );
    const selected = state.selected;
    if (!this.resultActionsReady() || selected === undefined) return hints;
    if (!state.preview && this.options.preview)
      hints.push(this.controls.hint("preview", "preview"));
    if (state.section.remove?.enabled(selected))
      hints.push(this.controls.hint("delete", state.section.remove.label));
    if (state.section.alternate)
      hints.push(this.controls.hint("alternate", state.section.alternate.label));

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

        return this.controller.section === section
          ? theme.fg("accent", `[${label}]`)
          : theme.fg("muted", label);
      })
      .join(theme.fg("muted", " | "));

    return compact ? ` ${tabs} ` : theme.fg("muted", "View: ") + tabs;
  }

  render(width: number): string[] {
    if (this.controller.closed) return [];
    const height = this.environment.tui.terminal.rows;

    if (this.width !== width || this.height !== height) {
      this.width = width;
      this.height = height;
      this.controller.cancelConfirmation();
    }

    return this.renderBody(width, height);
  }

  private renderBody(width: number, height: number): string[] {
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
    const state = this.controller;
    const status = state.snapshot?.message;
    const heading = this.heading(compact);
    const message = this.footerMessage();
    const lines = compact ? [""] : ["", heading];

    if (!state.preview && !this.options.inspection) {
      if (this.input.getValue() !== state.query) this.input.setValue(state.query);
      const inputLines = this.input.render(width);
      lines.push(...(compact ? inputLines : ["", ...inputLines, ""]));
    }

    if (status) lines.push(theme.fg("muted", `  ${displayText(status)}`));
    const footer = this.footer({
      width,
      compact,
      message,
      maxRows: contentHeight - lines.length - 2
    });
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
    const state = this.controller;
    const { theme } = this.environment;
    const selected = state.selected;
    if (state.status === "loading") lines.push(theme.fg("dim", "  Loading collection…"));
    else if (state.searchNotice) lines.push(theme.fg("dim", "  Searching collection…"));
    else if (state.status === "unavailable")
      lines.push(
        ...wrapTextWithAnsi(`Unavailable: ${displayText(state.error)}`, width - 4)
          .slice(0, available)
          .map((line) => theme.fg("error", `  ${line}`))
      );
    else if (state.preview && selected !== undefined && this.options.preview)
      return this.renderPreview(this.options.preview(selected), lines, width, available);
    else this.renderResults(lines, width, available);
  }

  private footerMessage(): FooterMessage | undefined {
    const state = this.controller;
    if (state.busy)
      return {
        text:
          state.pendingAction === "delete"
            ? (state.section.remove?.pending ?? "Deleting…")
            : "Working…",
        color: "dim"
      };
    if (state.armed && state.section.remove)
      return { text: state.section.remove.confirmation, color: "warning" };

    return undefined;
  }

  private renderPreview(
    content: { text: string; metadata?: string },
    lines: string[],
    width: number,
    available: number
  ) {
    const state = this.controller;
    const { theme } = this.environment;
    const metadataRows = content.metadata === undefined ? 0 : 2;
    this.pageSize = Math.max(1, available - metadataRows);
    this.textPreview.setText(content.text);
    this.textPreview.setViewport({ height: this.pageSize, scroll: state.previewScroll });
    const preview = this.textPreview.render(width - 4);

    if (content.metadata !== undefined) {
      if (available > 1) lines.push(theme.fg("dim", `  ${displayText(content.metadata)}`));
      if (available > 2) lines.push("");
    }

    if (this.textPreview.loading) {
      lines.push(theme.fg("dim", "  Preparing full preview…"));

      return;
    }

    state.previewScroll = this.textPreview.scroll;
    lines.push(...preview.map((line) => `  ${line}`));

    return this.textPreview.overflow;
  }

  private renderResults(lines: string[], width: number, available: number) {
    const state = this.controller;
    const { theme } = this.environment;

    if (!state.results.length) {
      lines.push(
        theme.fg(
          "dim",
          (state.snapshot?.items.length ?? 0) > 0
            ? "  No search matches."
            : "  Collection is empty."
        )
      );

      return;
    }

    const selected = state.selected;
    const details =
      this.options.details && selected !== undefined
        ? this.detailRows(this.options.details(selected), width - 4)
        : [];
    // Details reserve at most half of the rows. The results take the rest, up to 10 rows, and details fill any rows that the results leave.
    const half = Math.floor(available / 2);
    const space =
      available - (details.length > 0 && half >= 2 ? Math.min(details.length + 1, half) : 0);
    const selectedIndex = state.selectedIndex;
    const resultRows = Math.min(10, Math.max(1, space - (state.results.length > space ? 1 : 0)));
    this.pageSize = resultRows;
    const { lines: rows } = renderWindowedList({
      items: state.results,
      selectedIndex,
      width,
      maxRows: resultRows,
      theme: {
        selectedPrefix: (text) => theme.fg("accent", text),
        selectedText: (text) => theme.fg("accent", text),
        description: (text) => theme.fg("muted", text),
        scrollInfo: (text) => theme.fg("dim", text),
        noMatch: (text) => theme.fg("dim", text)
      },
      format: (items) => this.options.format(items, theme)
    });
    if (state.results.length > resultRows)
      rows.push(theme.fg("dim", `  (${selectedIndex + 1}/${state.results.length})`));
    const shown = rows.slice(0, space);
    lines.push(...shown);

    // One blank row separates the details from the results.
    const room = available - shown.length - 1;
    if (!details.length || room < 1) return;
    const cut = details.length > room;
    lines.push("", ...details.slice(0, cut ? room - 1 : room).map((row) => `  ${row}`));
    if (cut) lines.push(theme.fg("dim", "  …"));
  }

  /** Wraps once per text and width, not on every render. */
  private detailRows(text: string, width: number): string[] {
    if (this.detailLayout?.text !== text || this.detailLayout.width !== width)
      this.detailLayout = { text, width, rows: wrapRows(text, width) };

    return this.detailLayout.rows;
  }
}
