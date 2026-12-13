import { displayText, sliceTerminalText, styledOutput } from "@pi-mono/libs/tui/terminal-text";

import type { TaskMetadata } from "./model.ts";

export function sanitizeTaskDescription(text: string): string {
  return displayText(styledOutput(text.replaceAll("\t", "  ")));
}

export function excerpt(text: string, maximum: number): string {
  const points = Array.from(text);

  if (points.length <= maximum) return text;
  const end = points.slice(0, maximum - 1).join("").length;

  return sliceTerminalText(text, 0, end).text + "…";
}

export function presentTaskMetadata(metadata: TaskMetadata): string {
  const json = JSON.stringify(metadata).replace(
    /[\x7f-\x9f]/g,
    (control) => `\\u${control.charCodeAt(0).toString(16).padStart(4, "0")}`
  );

  return excerpt(json, 4000);
}
