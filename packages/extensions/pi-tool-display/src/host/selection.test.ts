import { expect, it } from "vite-plus/test";

import { builtinMcpToolInfo } from "../adapters/builtin/mcp/test-fixture.ts";
import { loadDisplaySettings } from "../settings.ts";
import { selectAdapter } from "./selection.ts";

const owner = { renderCall: () => ({ render: () => [], invalidate() {} }) };

const mcpInfo = builtinMcpToolInfo("docs", "search");

it("applies exact-name renderer overrides before native and extension adapters", () => {
  for (const { native, name, info, auto } of [
    { native: true, name: "grep", info: undefined, auto: "pi:grep" },
    { native: false, name: mcpInfo.name, info: mcpInfo, auto: "builtin:mcp" }
  ]) {
    for (const mode of ["auto", "original", "generic"] as const) {
      const settings = loadDisplaySettings([
        {
          path: "settings",
          settings: { "ext.pi-tool-display": { rendererOverrides: { [name]: mode } } }
        }
      ]);
      const expected = { original: undefined, generic: "generic", auto };
      expect(selectAdapter({ settings, name, original: owner, native, info })?.id).toBe(
        expected[mode]
      );
    }

    const invalid = loadDisplaySettings([
      { path: "settings", settings: { "ext.pi-tool-display": { showParameters: "invalid" } } }
    ]);
    expect(
      selectAdapter({ settings: invalid, name, original: owner, native, info })
    ).toBeUndefined();
  }

  // Prototype-like names without an override keep automatic selection: a renderer slot stays (not generic), and a tool without one gets a generic card (not original).
  const overridden = loadDisplaySettings([
    {
      path: "settings",
      settings: { "ext.pi-tool-display": { rendererOverrides: { grep: "generic" } } }
    }
  ]);

  for (const name of ["toString", "constructor"]) {
    expect(
      selectAdapter({ settings: overridden, name, original: owner, native: false })
    ).toBeUndefined();
    expect(
      selectAdapter({ settings: overridden, name, original: undefined, native: false })?.id
    ).toBe("generic");
  }
});
