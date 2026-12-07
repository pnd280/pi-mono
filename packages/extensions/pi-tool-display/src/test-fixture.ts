import type { AssistantMessage } from "@earendil-works/pi-ai";
import { rgbColor } from "@earendil-works/pi-tui";
import { createFixtureMessage } from "@pi-mono/libs/validation/provider";

import type { DisplayContext, DisplayTheme } from "./rendering/types.ts";

export const plainTheme: DisplayTheme = {
  fg: (_color, text) => text,
  bg: (_color, text) => text,
  bold: (text) => text,
  style: (text) => text,
  colors: {
    toolPendingBg: rgbColor(0, 0, 0),
    toolDiffContext: rgbColor(128, 128, 128),
    toolDiffAdded: rgbColor(0, 128, 0),
    toolDiffRemoved: rgbColor(128, 0, 0)
  }
};

export function renderContext(overrides: Partial<DisplayContext> = {}): DisplayContext {
  return {
    args: {},
    state: {},
    toolCallId: "fixture",
    cwd: "/project",
    lastComponent: undefined,
    executionStarted: true,
    argsComplete: true,
    isPartial: false,
    expanded: false,
    showImages: false,
    isError: false,
    durationMs: undefined,
    outputPad: 1,
    keyText: (keybinding) => keybinding,
    keyHint: (keybinding, description) => `${keybinding} ${description}`,
    invalidate() {},
    ...overrides
  };
}

export function assistantMessage(
  content: AssistantMessage["content"],
  timestamp = 1
): AssistantMessage {
  return {
    ...createFixtureMessage(
      { api: "anthropic-messages", provider: "fixture", id: "offline" },
      timestamp
    ),
    content,
    stopReason: "toolUse"
  };
}
