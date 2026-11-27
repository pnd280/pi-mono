import type { KeyId } from "@earendil-works/pi-tui";
import {
  KeyControls,
  requireCancelKey,
  type KeybindingSource,
  type KeyControl
} from "@pi-mono/libs/tui/keybindings";

type PanelKind = "panel" | "task" | "job";

export type PanelAction =
  | "cancel"
  | "confirm"
  | "up"
  | "down"
  | "pageUp"
  | "pageDown"
  | "expand"
  | "first"
  | "last"
  | "nextView"
  | "previousView"
  | "abort"
  | "background";

const configured = [
  ["cancel", "tui.select.cancel"],
  ["confirm", "tui.select.confirm"],
  ["up", "tui.select.up"],
  ["down", "tui.select.down"],
  ["pageUp", "tui.select.pageUp"],
  ["pageDown", "tui.select.pageDown"],
  ["expand", "app.tools.expand"]
] as const;

/**
 * Navigation, hints, and fullscreen ownership use the same live bindings and precedence. Cancel is the first control of every kind, so the panel and both viewers reach it with the same key, and construction fails without one.
 */
export class PanelControls {
  private readonly controls: KeyControls<PanelAction>;

  constructor(keys: KeybindingSource, kind: PanelKind) {
    const fixed: [PanelAction, KeyId][] =
      kind === "panel"
        ? [
            ["nextView", "tab"],
            ["previousView", "shift+tab"],
            ["abort", "ctrl+d"],
            ["background", "ctrl+b"]
          ]
        : [
            ["abort", "ctrl+d"],
            ["first", "home"],
            ["last", "end"]
          ];

    this.controls = new KeyControls<PanelAction>(keys, [
      ...configured
        .filter(([action]) =>
          action === "confirm" ? kind === "panel" : action !== "expand" || kind === "task"
        )
        .map(([action, id]): KeyControl<PanelAction> => ({
          action,
          id,
          // Leave copying and interruption to the host, as the shared browser does.
          ...(action === "cancel" ? { exclude: (key: KeyId) => key === "ctrl+c" } : {})
        })),
      ...fixed.map(([action, key]) => ({ action, key }))
    ]);
    requireCancelKey(this.controls.label("cancel"), "Subagents panel");
  }

  actionFor(data: string): PanelAction | undefined {
    return this.controls.actionFor(data);
  }

  hint(action: PanelAction, label: string): string {
    return this.controls.hint(action, label);
  }

  /** The forward view key, or the reverse key when a remapping takes the forward one. */
  viewHint(): string {
    return this.hint(this.controls.label("nextView") ? "nextView" : "previousView", "view");
  }

  navigationHints(label: string): string[] {
    return this.controls.navigationHints("up", "down", label);
  }

  scrollHints(): string[] {
    const first = this.controls.label("first");
    const last = this.controls.label("last");

    return [
      ...this.navigationHints("scroll"),
      ...this.controls.navigationHints("pageUp", "pageDown", "page"),
      ...(first && last
        ? [`${first}/${last} first/last`]
        : [this.hint("first", "first"), this.hint("last", "last")])
    ];
  }
}
