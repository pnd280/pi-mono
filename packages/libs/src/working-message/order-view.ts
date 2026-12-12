import type { Theme } from "@earendil-works/pi-coding-agent";
import type { Component } from "@earendil-works/pi-tui";

import type { SettingsScope } from "../settings-file/index.ts";
import {
  renderSettingsMenu,
  settingsLoadFeedback,
  settingsSaveFeedback,
  settingsSaveFailure,
  type SettingsFeedback
} from "../tui/components/settings-menu/index.ts";
import { KeyControls, type KeybindingSource, type KeyControl } from "../tui/keybindings/index.ts";

type OrderSettingsItem = { id: string; label: string; description: string };

export type OrderSettingsScope = {
  id: SettingsScope;
  destination: string;
  isSet: boolean;
  order: readonly string[];
  inheritFrom?: SettingsScope;
};

type OrderSettingsOptions = {
  items: readonly OrderSettingsItem[];
  scopes: readonly OrderSettingsScope[];
  initialScope: SettingsScope;
  warnings: readonly string[];
  theme: Pick<Theme, "fg" | "bold">;
  keys: KeybindingSource;
  rows(): number;
  requestRender(): void;
  save(scope: SettingsScope, order: readonly string[]): { overridden: boolean; warnings: string[] };
  close(): void;
};

type OrderAction =
  | "save"
  | "close"
  | "up"
  | "down"
  | "nextScope"
  | "previousScope"
  | "moveUp"
  | "moveDown";

const orderControls: readonly KeyControl<OrderAction>[] = [
  { action: "save", key: "ctrl+s" },
  { action: "close", id: "tui.select.cancel" },
  { action: "close", key: "ctrl+c" },
  { action: "up", id: "tui.select.up" },
  { action: "down", id: "tui.select.down" },
  { action: "nextScope", key: "tab" },
  { action: "previousScope", key: "shift+tab" },
  { action: "moveUp", key: "shift+up" },
  { action: "moveDown", key: "shift+down" }
];

function saveFeedback(overridden: boolean, warnings: readonly string[]): SettingsFeedback {
  const feedback = settingsSaveFeedback(warnings);
  if (overridden)
    feedback.summary = warnings.length
      ? "Saved; project override active.\nSettings warning. Check files."
      : "Saved globally.\nProject override remains active.";

  return feedback;
}

export class OrderSettingsView implements Component {
  readonly capturesViewportInput = true;
  private items = new Map<string, OrderSettingsItem>();
  private readonly drafts: {
    scope: OrderSettingsScope;
    order: string[];
    saved: string[];
    isSet: boolean;
    inherits: boolean;
    selected: number;
  }[];
  private scopeIndex: number;
  private readonly controls: KeyControls<OrderAction>;
  private feedback: SettingsFeedback | undefined;
  private warning: SettingsFeedback | undefined;
  private closed = false;

  constructor(private readonly options: OrderSettingsOptions) {
    this.controls = new KeyControls(options.keys, orderControls);
    this.drafts = options.scopes.map((scope) => {
      const source = options.scopes.find((other) => other.id === scope.inheritFrom && other.isSet);
      const order = scope.isSet ? scope.order : (source?.order ?? scope.order);

      return {
        scope,
        order: [...order],
        saved: [...order],
        isSet: scope.isSet,
        inherits: !scope.isSet,
        selected: 0
      };
    });
    this.scopeIndex = Math.max(
      0,
      options.scopes.findIndex((scope) => scope.id === options.initialScope)
    );
    this.warning = settingsLoadFeedback(options.warnings);
    this.updateItems(options.items);
  }

  updateItems(items: readonly OrderSettingsItem[]): void {
    this.items = new Map(items.map((item) => [item.id, { ...item }]));

    for (const draft of this.drafts) {
      const newIds = items
        .map((item) => item.id)
        .filter((id) => !draft.order.includes(id))
        .sort();
      draft.order.push(...newIds);
      draft.saved.push(...newIds);
    }

    this.syncInheritedDrafts();
    this.options.requestRender();
  }

  private actionFor(data: string): OrderAction | undefined {
    const action = this.controls.actionFor(data);
    const scoped = action === "nextScope" || action === "previousScope";

    return scoped && this.drafts.length < 2 ? undefined : action;
  }

  handleInput(data: string): void {
    if (this.closed) return;
    const draft = this.current();
    const action = this.actionFor(data);

    if (action === "close") {
      this.closed = true;
      this.options.close();

      return;
    }

    if (action === "save") this.save();
    else if (action === "nextScope" || action === "previousScope") {
      const direction = action === "previousScope" ? -1 : 1;
      const next = (this.scopeIndex + direction + this.drafts.length) % this.drafts.length;
      if (next !== this.scopeIndex) this.feedback = undefined;
      this.scopeIndex = next;
    } else if (action === "moveUp" || action === "moveDown") {
      const next = draft.selected + (action === "moveUp" ? -1 : 1);
      const selectedId = draft.order[draft.selected];
      const nextId = draft.order[next];

      if (selectedId !== undefined && nextId !== undefined) {
        [draft.order[draft.selected], draft.order[next]] = [nextId, selectedId];
        draft.selected = next;
        draft.inherits = false;
        if (this.feedback?.severity !== "error") this.feedback = undefined;
      }
    } else if (draft.order.length && (action === "up" || action === "down")) {
      const delta = action === "up" ? -1 : 1;
      draft.selected = Math.max(0, Math.min(draft.selected + delta, draft.order.length - 1));
    }

    this.options.requestRender();
  }

  render(width: number): string[] {
    const draft = this.current();

    return renderSettingsMenu({
      width,
      height: Math.max(1, this.options.rows() - 2),
      theme: this.options.theme,
      title: "Working message",
      scope: draft.scope.id,
      scopes: this.drafts.map((entry) => ({
        ...entry.scope,
        label: entry.scope.id,
        isSet: entry.isSet,
        dirty: this.isDirty(entry)
      })),
      items: draft.order.map((id) => {
        const item = this.items.get(id);

        return {
          label: item?.label ?? id,
          description: item?.description ?? "unavailable"
        };
      }),
      selected: draft.selected,
      emptyLabel: "No registered components.",
      hints: [
        this.controls.hint("save", "save"),
        this.controls.hint("close", "close"),
        ...(this.drafts.length > 1
          ? [
              this.controls.label("nextScope")
                ? this.controls.hint("nextScope", "scope")
                : this.controls.hint("previousScope", "scope")
            ]
          : []),
        ...(draft.order.length
          ? [
              ...this.controls.navigationHints("up", "down", "select"),
              ...this.controls.navigationHints("moveUp", "moveDown", "move")
            ]
          : [])
      ],
      feedback: this.feedback ?? this.warning
    });
  }

  invalidate(): void {}

  private current() {
    const draft = this.drafts[this.scopeIndex];
    if (!draft) throw new Error("Order settings scope does not exist.");

    return draft;
  }

  private isDirty(draft: ReturnType<OrderSettingsView["current"]>): boolean {
    return (
      draft.order.length !== draft.saved.length ||
      draft.order.some((id, index) => id !== draft.saved[index])
    );
  }

  private syncInheritedDrafts(): void {
    for (const draft of this.drafts) {
      if (draft.isSet) continue;
      const source = this.drafts.find(
        (other) => other.scope.id === draft.scope.inheritFrom && other.isSet
      );
      if (!source) continue;
      const selected = draft.order[draft.selected];
      draft.saved = [...source.saved];
      if (!draft.inherits) continue;
      draft.order = [...source.saved];
      draft.selected = selected === undefined ? 0 : Math.max(0, draft.order.indexOf(selected));
    }
  }

  private save(): void {
    const draft = this.current();

    try {
      const { overridden, warnings } = this.options.save(draft.scope.id, [...draft.order]);
      this.feedback = saveFeedback(overridden, warnings);
      this.warning =
        this.feedback.severity === "warning"
          ? settingsLoadFeedback([this.feedback.detail ?? this.feedback.summary])
          : undefined;
      draft.saved = [...draft.order];
      draft.isSet = true;
      this.syncInheritedDrafts();
    } catch (error) {
      this.feedback = settingsSaveFailure(error);
    }
  }
}
