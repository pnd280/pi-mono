import {
  CustomMessageComponent,
  type AgentToolResult,
  type MessageRenderer
} from "@earendil-works/pi-coding-agent";
import { createToolDisplayRenderers } from "pi-tool-display/renderers";
import { expect } from "vite-plus/test";

import type { ToolDisplayAdapter } from "../contracts.ts";
import { plainTheme as theme, renderContext } from "../test-fixture.ts";

export function renderCard(
  name: string,
  adapter: ToolDisplayAdapter,
  args: unknown,
  result: AgentToolResult<unknown>,
  { expanded = false, showParameters = false, widths = [120] } = {}
): string {
  const renderers = createToolDisplayRenderers(name, adapter, { showParameters });
  const context = renderContext({ args, expanded });
  const pending = renderers.renderCall(args, theme, { ...context, isPartial: true });
  pending.render(widths[0] ?? 120);
  const body = renderers.renderResult(result, context, theme, context);
  const call = renderers.renderCall(args, theme, context);
  let output = "";

  for (const width of widths) {
    pending.render(width);
    call.render(width);
    output = body.render(width).join("\n");
  }

  return output;
}

export function expectMessageUnchanged(
  renderer: MessageRenderer,
  customType: string,
  content: string,
  details: unknown,
  marker: string,
  failure?: string
): void {
  const message = {
    role: "custom" as const,
    customType,
    content,
    display: true,
    timestamp: 0,
    details
  };
  const before = structuredClone(message);
  const component = new CustomMessageComponent(message, renderer);

  for (const expanded of [false, true]) {
    component.setExpanded(expanded);

    for (const width of [12, 80]) {
      component.invalidate();
      expect(component.render(width).join("\n"), failure).toContain(marker);
    }
  }

  expect(message).toEqual(before);
}
