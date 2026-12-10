import { isKeyRepeat, matchesKey, type KeyId } from "@earendil-works/pi-tui";

import { KeyControls, type KeybindingSource } from "../../keybindings/index.ts";

export type BrowserAction =
  | "copy"
  | "cancel"
  | "confirm"
  | "up"
  | "down"
  | "pageUp"
  | "pageDown"
  | "switch"
  | "switchBack"
  | "preview"
  | "alternate"
  | "delete"
  | "search"
  | "ignore";

type BoundAction = Exclude<BrowserAction, "search" | "ignore">;

const configured = [
  ["copy", "tui.input.copy"],
  ["cancel", "tui.select.cancel"],
  ["confirm", "tui.select.confirm"],
  ["up", "tui.select.up"],
  ["down", "tui.select.down"],
  ["pageUp", "tui.select.pageUp"],
  ["pageDown", "tui.select.pageDown"]
] as const;

const fixed = [
  ["preview", "ctrl+p"],
  ["alternate", "alt+enter"],
  ["delete", "delete"],
  ["switch", "tab"],
  ["switchBack", "shift+tab"]
] as const;

export class BrowserControls extends KeyControls<BoundAction> {
  constructor(keys: KeybindingSource) {
    super(keys, [
      ...configured.map(([action, id]) => ({
        action,
        id,
        ...(action === "cancel" ? { exclude: (key: KeyId) => key === "ctrl+c" } : {})
      })),
      ...fixed.map(([action, key]) => ({ action, key }))
    ]);
  }

  browserAction(data: string): BrowserAction {
    const action = this.actionFor(data);
    if (action) return action === "delete" && isKeyRepeat(data) ? "ignore" : action;

    return matchesKey(data, "ctrl+c") ? "ignore" : "search";
  }

  override hint(action: BoundAction, label: string): string {
    if (action !== "delete") return super.hint(action, label);
    const key = this.label(action);

    return key ? `${key}×2 ${label}` : `${label} unavailable`;
  }
}
