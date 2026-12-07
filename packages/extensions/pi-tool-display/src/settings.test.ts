import { expect, it } from "vite-plus/test";

import { loadDisplaySettings, SETTINGS_KEY } from "./settings.ts";

const source = (section: unknown, path = "global/settings.json") => ({
  path,
  settings: { [SETTINGS_KEY]: section }
});

it.each([
  [{ showParameters: "true" }, ".showParameters"],
  [{ collapsedMode: "verbose" }, ".collapsedMode"],
  [{ rendererOverrides: [] }, ".rendererOverrides"],
  [{ rendererOverrides: { read: "special" } }, ".rendererOverrides"],
  [{ rendererOverrides: { "": "auto" } }, ".rendererOverrides"],
  [
    {
      showParameters: true,
      rendererOverrides: { read: { toString: "generic" }, write: "generic" }
    },
    ".rendererOverrides.read"
  ],
  [
    { rendererOverrides: { read: [{ toString: null }], write: "generic" } },
    ".rendererOverrides.read"
  ],
  [null, ""],
  [[], ""],
  [{ other: {} }, ".other"]
])("rejects the whole display configuration for invalid section %j", (section, field) => {
  const sources = [
    source(section),
    source(
      { showParameters: true, collapsedMode: "compact", rendererOverrides: { read: "auto" } },
      "project/settings.json"
    )
  ];
  const supplied = structuredClone(sources);
  const settings = loadDisplaySettings(sources);
  expect(settings).toMatchObject({
    valid: false,
    showParameters: false,
    collapsedMode: "summary",
    rendererOverrides: new Map()
  });
  expect(settings.warnings).toContainEqual(
    expect.stringContaining(`global/settings.json: invalid ext.pi-tool-display${field}`)
  );
  expect(sources).toEqual(supplied);
});

it("treats prototype-like renderer names as exact keys and validates their values", () => {
  const overrides: unknown = JSON.parse(
    '{"__proto__":"generic","constructor":"original","toString":"auto"}'
  );
  const settings = loadDisplaySettings([source({ rendererOverrides: overrides })]);
  expect(settings.valid).toBe(true);
  expect([...settings.rendererOverrides].sort(([a], [b]) => a.localeCompare(b))).toEqual([
    ["__proto__", "generic"],
    ["constructor", "original"],
    ["toString", "auto"]
  ]);
  const invalid: unknown = JSON.parse('{"__proto__":false}');
  expect(loadDisplaySettings([source({ rendererOverrides: invalid })])).toMatchObject({
    valid: false,
    rendererOverrides: new Map()
  });
});
