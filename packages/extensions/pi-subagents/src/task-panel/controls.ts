import type { KeyId } from "@earendil-works/pi-tui";
import {
  KeyControls,
  requireCancelKey,
  type KeybindingSource,
  type KeyControl
} from "@pi-mono/libs/tui/keybindings";

type PanelKind = "panel" | "task" | "job";

const configured = [
  ["cancel", "tui.select.cancel"],
  ["confirm", "tui.select.confirm"],
  ["up", "tui.select.up"],
  ["down", "tui.select.down"],
  ["pageUp", "tui.select.pageUp"],
  ["pageDown", "tui.select.pageDown"],
  ["expand", "app.tools.expand"]
] as const;

const PANEL_KEYS = [
  ["nextView", "tab"],
  ["previousView", "shift+tab"],
  ["abort", "ctrl+d"],
  ["background", "ctrl+b"]
] as const;

const DETAIL_KEYS = [
  ["abort", "ctrl+d"],
  ["first", "home"],
  ["last", "end"]
] as const;

export type PanelAction = (typeof configured | typeof PANEL_KEYS | typeof DETAIL_KEYS)[number][0];

export class PanelControls extends KeyControls<PanelAction> {
  constructor(keys: KeybindingSource, kind: PanelKind) {
    super(keys, [
      ...configured
        .filter(([action]) =>
          action === "confirm" ? kind === "panel" : action !== "expand" || kind === "task"
        )
        .map(([action, id]): KeyControl<PanelAction> => ({
          action,
          id,
          ...(action === "cancel" ? { exclude: (key: KeyId) => key === "ctrl+c" } : {})
        })),
      ...(kind === "panel" ? PANEL_KEYS : DETAIL_KEYS).map(([action, key]) => ({ action, key }))
    ]);
    requireCancelKey(this.label("cancel"), "Subagents panel");
  }

  viewHint(): string {
    return this.hint(this.label("nextView") ? "nextView" : "previousView", "view");
  }

  scrollHints(): string[] {
    const first = this.label("first");
    const last = this.label("last");

    return [
      ...this.navigationHints("up", "down", "scroll"),
      ...this.navigationHints("pageUp", "pageDown", "page"),
      ...(first && last
        ? [`${first}/${last} first/last`]
        : [this.hint("first", "first"), this.hint("last", "last")])
    ];
  }
}
