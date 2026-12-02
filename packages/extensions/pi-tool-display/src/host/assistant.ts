import type { AssistantMessage, AssistantMessageEvent } from "@earendil-works/pi-ai";
import { AssistantMessageComponent } from "@earendil-works/pi-coding-agent";
import {
  Container,
  Markdown,
  MouseRegion,
  sliceByColumn,
  Spacer,
  truncateToWidth,
  type Component
} from "@earendil-works/pi-tui";
import { inspectedSource, OwnedHooks } from "@pi-mono/libs/owned-hooks";
import { TUI_GLYPHS } from "@pi-mono/libs/tui/glyphs";

export const updateHashes = new Set([
  "459e35194d5d6a0c57f2014f286adf578e3c846b63472bf3b2f394c89d8817fb",
  "1360563a5ebd3ce35aa4c13b83ede21eb80b8ce0bde448e31e22c55824223a2c"
]);

export function assistantPresentationCompatible(): boolean {
  // oxlint-disable-next-line typescript/unbound-method
  return inspectedSource(AssistantMessageComponent.prototype.updateContent, updateHashes);
}

type AssistantInternals = {
  contentContainer: Container;
  hideThinkingBlock: boolean;
  outputPad: number;
  lastMessage?: AssistantMessage;
  isStreaming: boolean;
  thinkingVisibilityOverrides: Map<number, boolean>;
};

const internals = (component: AssistantMessageComponent) =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion, slop/no-chained-type-assertions
  component as unknown as AssistantInternals;

const presented = new WeakMap<AssistantMessageComponent, Set<number>>();

export function trackThinkingCompletion(
  component: AssistantMessageComponent | undefined,
  event: AssistantMessageEvent
): void {
  if (component && event.type === "thinking_end") presented.get(component)?.add(event.contentIndex);
}

export function assistantBoundaryKind(
  component: AssistantMessageComponent
): "group" | "run" | undefined {
  const content = component.children.flatMap((child) =>
    child instanceof Container ? child.children : []
  );
  if (!content.length) return;
  if (!presented.has(component)) return "run";

  return content.some((child) => !(child instanceof Spacer) && !(child instanceof MouseRegion))
    ? "run"
    : "group";
}

function suppressCompletedThinking(component: AssistantMessageComponent): void {
  const state = internals(component);
  const content = state.lastMessage?.content;
  if (!content) return;
  const ended = presented.get(component);
  const hidden: boolean[] = [];
  let nonempty = false;
  let complete = true;

  for (let index = 0; index <= content.length; index++) {
    const block = content[index];

    if (block?.type === "thinking") {
      nonempty ||= !!block.thinking.trim();
      complete &&= !state.isStreaming || ended?.has(index) === true;
      continue;
    }

    if (nonempty)
      hidden.push(
        complete &&
          (state.thinkingVisibilityOverrides.get(hidden.length) ?? state.hideThinkingBlock)
      );

    nonempty = false;
    complete = true;
  }

  removeThinkingRows(state.contentContainer, hidden);
}

function removeThinkingRows(container: Container, hidden: readonly boolean[]): void {
  const regions = container.children.filter((child) => child instanceof MouseRegion);
  if (regions.length !== hidden.length || !hidden.some(Boolean)) return;
  const suppressed = new Set(regions.filter((_region, index) => hidden[index]));
  const children: Component[] = [];

  for (const child of container.children) {
    if (child instanceof MouseRegion && suppressed.has(child)) continue;
    if (child instanceof Spacer && children.at(-1) instanceof Spacer) continue;
    children.push(child);
  }

  while (children.at(-1) instanceof Spacer) children.pop();
  container.children = children;
}

function markProse(component: AssistantMessageComponent): void {
  const { contentContainer: container, outputPad: padding } = internals(component);

  container.children = container.children.map((child): Component => {
    if (!(child instanceof Markdown)) return child;

    let cached: { width: number; source: readonly string[]; rows: string[] } | undefined;

    return {
      invalidate() {
        cached = undefined;
        child.invalidate();
      },
      render(width) {
        const contentWidth = Math.max(1, width - 2);
        const source = child.render(contentWidth + padding * 2);
        if (cached?.width === width && cached.source === source) return cached.rows;

        const rows = source.map((row, index) => {
          const prefix = index === 0 ? `${TUI_GLYPHS.bullet} ` : "  ";

          return truncateToWidth(
            `${prefix}${sliceByColumn(row, padding, contentWidth)}`,
            width,
            ""
          );
        });
        cached = { width, source, rows };

        return rows;
      }
    };
  });
}

export function bindAssistantPresentation(
  component: AssistantMessageComponent,
  changed: () => void
): (() => void) | undefined {
  // oxlint-disable-next-line typescript/unbound-method
  const previous = component.updateContent;
  if (!inspectedSource(previous, updateHashes)) return undefined;
  const hooks = new OwnedHooks();
  let active = true;
  presented.set(component, new Set());

  const update: typeof previous = function (this: AssistantMessageComponent, message, streaming) {
    previous.call(this, message, streaming);
    if (!active) return;
    suppressCompletedThinking(this);
    markProse(this);
    changed();
  };

  const release = () => {
    active = false;
    presented.delete(component);
    hooks.restore();
    component.invalidate();
  };

  try {
    hooks.replace(component, "updateContent", update);
    suppressCompletedThinking(component);
    markProse(component);
  } catch (error) {
    release();
    throw error;
  }

  return release;
}
