import { initTheme, type AgentToolResult } from "@earendil-works/pi-coding-agent";
import { getCapabilities, setCapabilityOverrides } from "@earendil-works/pi-tui";
import { createToolDisplayRenderers as createPublicRenderers } from "pi-tool-display/renderers";
import { beforeAll, describe, expect, it } from "vite-plus/test";

import { nativeAdapter, type ToolDisplayAdapter } from "../adapters/index.ts";
import { plainTheme as theme, renderContext as context } from "../test-fixture.ts";
import { TranscriptCoordinator } from "../transcript/coordinator.ts";
import { createToolDisplayRenderers } from "./cards.ts";

function result(text: string): AgentToolResult<unknown> {
  return { content: [{ type: "text", text }], details: undefined };
}

beforeAll(() => {
  initTheme("dark", false);
});

describe("tool display renderers", () => {
  it("keeps borrowed arguments and results unchanged while standalone slots refresh and reflow", () => {
    const adapter: ToolDisplayAdapter = {
      id: "owner:standalone-meaning",
      family: "invocation",
      mcp: (_args, supplied) => {
        const tool = typeof supplied?.details === "string" ? supplied.details : "pending";

        return {
          server: "docs",
          tool,
          content: [{ type: "text", text: `typed ${tool}` }]
        };
      },
      outcome: (supplied) => {
        if (supplied.details === "failed") return "failure";

        return supplied.details === "cancelled" ? "cancelled" : "success";
      }
    };
    const renderer = createPublicRenderers("lookup", adapter);
    const current = context({ args: { query: "needle" } });
    const header = renderer.renderCall(current.args, theme, { ...current, isPartial: true });
    header.render(100);
    const first = { ...result("flattened"), details: "search" };
    const borrowed = [
      {
        value: { supplied: first, args: current.args },
        before: structuredClone({ supplied: first, args: current.args })
      }
    ];
    let output = renderer.renderResult(first, current, theme, current);

    for (const [details, isError, isPartial] of [
      ["search", false, false],
      ["failed", false, false],
      ["cancelled", true, false],
      ["cancelled", false, true],
      ["search", true, false],
      ["list", false, false]
    ] as const) {
      const supplied = { ...result("flattened"), details };
      borrowed.push({
        value: { supplied, args: current.args },
        before: structuredClone({ supplied, args: current.args })
      });
      output = renderer.renderResult(supplied, { expanded: false, isPartial }, theme, {
        ...current,
        isError,
        lastComponent: output
      });

      header.render(100);
      output.render(100);
      header.invalidate();
      header.render(100);
      output.render(100);
      expect(borrowed.map(({ value }) => value)).toEqual(borrowed.map(({ before }) => before));
    }

    const source = Array.from({ length: 30 }, (_, index) => `row ${index}`).join("\n");
    const raw = result(source);
    const shell = createPublicRenderers("bash", nativeAdapter("bash"));

    for (const expanded of [false, true]) {
      const shellContext = context({ expanded });
      const rows = shell.renderResult(raw, shellContext, theme, shellContext);
      for (const width of [10, 80]) rows.render(width);
    }

    expect(raw).toEqual(result(source));
  });

  it.each(["patch", "live preview", "saved output"])(
    "keeps an image result unchanged when %s replaces retained text",
    (replacement) => {
      const images = getCapabilities().images;
      const coordinator = new TranscriptCoordinator("substituted-image-body");

      try {
        const adapter =
          replacement === "patch"
            ? { id: "owner:patch", family: "invocation" as const, patch: true }
            : nativeAdapter("bash")!;
        const call = coordinator.add({
          reference: { messageTimestamp: 1, contentIndex: 0, toolCallId: "image-result" },
          name: replacement === "patch" ? "owner_patch" : "bash",
          args: { command: "fixture" },
          adapter,
          origin: "live"
        });
        const supplied = {
          content: [
            { type: "text" as const, text: "retained text" },
            { type: "image" as const, mimeType: "image/png", data: "private-image-bytes" }
          ],
          details: { patch: "@@ -1 +1 @@\n-old\n+new\n" }
        };
        const original = structuredClone(supplied);
        coordinator.result(call, supplied, {
          outcome: "success",
          partial: replacement === "live preview"
        });
        if (replacement === "live preview")
          coordinator.preview(call, { text: "substituted output" });
        if (replacement === "saved output")
          coordinator.setSavedOutput(call, { path: "saved-output", text: "substituted output" });
        const renderer = createToolDisplayRenderers(call.name, adapter, {
          binding: { call, coordinator }
        });

        for (const expanded of [false, true]) {
          coordinator.expand(call, expanded);

          for (const capability of [null, "kitty"] as const) {
            setCapabilityOverrides({ images: capability });

            for (const showImages of [false, true]) {
              const current = context({
                args: call.args,
                expanded,
                showImages,
                isPartial: replacement === "live preview"
              });
              renderer.renderResult(supplied, current, theme, current).render(100);
            }
          }
        }

        expect(supplied).toEqual(original);
      } finally {
        setCapabilityOverrides({ images });
        coordinator.dispose();
      }
    }
  );
});
