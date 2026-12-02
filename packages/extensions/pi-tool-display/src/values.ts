import { displayText } from "@pi-mono/libs/tui/terminal-text";

export function record(value: unknown): Readonly<Record<string, unknown>> {
  if (value === null || typeof value !== "object") return {};

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return value as Readonly<Record<string, unknown>>;
}

export function stringField(value: unknown): string {
  return typeof value === "string" ? displayText(value) : "";
}
