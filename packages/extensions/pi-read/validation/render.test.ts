import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { hostFixture } from "@pi-mono/libs/validation/interactive-host";
import { expect, it, onTestFinished } from "vite-plus/test";

import selectiveRead from "../index.ts";

const SOURCE = [
  "function demo() {",
  '\tconst label = "界😀 wide";',
  '\treturn label + "\\tend";',
  "}",
  "demo();"
].join("\n");

it("shows a selected read as its call line collapsed and as source once expanded", async () => {
  const fixture = await hostFixture([selectiveRead], "regular");
  onTestFinished(fixture.dispose);
  const { send: input } = await fixture.start();
  const faux = fauxProvider({ provider: "read", models: [{ id: "offline" }] });
  fixture.modelRuntime.registerNativeProvider(faux.provider);
  const { host, session, terminal } = fixture;
  await session.setModel(faux.getModel());
  const path = join(fixture.directory, "demo.ts");
  await writeFile(path, SOURCE);
  faux.setResponses([
    fauxAssistantMessage([
      fauxToolCall("read", {
        path,
        limit: 4,
        selection: { startLine: 2, startColumn: 9, endLine: 3, endColumn: 8 }
      })
    ]),
    fauxAssistantMessage("done")
  ]);
  await session.prompt("go");
  const shown = () =>
    host.renderer.render(terminal.columns).map((line) => stripTerminalSequences(line).trim());
  const source = [
    "function demo() {",
    'const label = "界😀 wide";',
    'return label + "\\tend";',
    "}"
  ];
  const call = [`read ${path}`, "lines 1-4 · selection 2:9-3:8"];

  const collapsed = shown();
  expect(collapsed).toEqual(expect.arrayContaining([...call, "ctrl+o to expand"]));
  expect(collapsed.filter((line) => source.includes(line))).toEqual([]);
  expect(collapsed.join("\n")).not.toContain("Selected source preview");

  input("\x0f");
  const expanded = shown();
  const top = expanded.indexOf(call[0]!);
  expect(expanded.slice(top, top + call.length + source.length)).toEqual([...call, ...source]);
  expect(expanded.filter((line) => source.includes(line))).toEqual(source);
  expect(expanded.join("\n")).not.toContain("Selected source preview");
});
