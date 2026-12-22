import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import type { TuiMode } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, TuiAltScreen, visibleWidth } from "@earendil-works/pi-tui";
import { hostFixture } from "@pi-mono/libs/validation/interactive-host";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import toolDisplay from "../index.ts";
import { useStepPatchDeadline } from "./bounded-diff/index.ts";

type Display = Awaited<ReturnType<typeof displayHost>>;

async function displayHost(mode: TuiMode) {
  const fixture = await hostFixture([toolDisplay], mode);
  onTestFinished(fixture.dispose);
  const { send: input } = await fixture.start();
  const faux = fauxProvider({ provider: "display", models: [{ id: "offline" }] });
  fixture.modelRuntime.registerNativeProvider(faux.provider);
  const session = fixture.session;
  await session.setModel(faux.getModel());
  session.setActiveToolsByName(["read", "ls", "grep", "bash", "edit", "write"]);
  const path = (name: string) => join(fixture.directory, name);

  return { session, host: fixture.host, terminal: fixture.terminal, faux, input, path };
}

function transcript({ host, terminal }: Display): string[] {
  return host.renderer.render(terminal.columns).map(stripTerminalSequences);
}

function overflowing(display: Display, shown: string[]): string[] {
  return shown.filter((line) => visibleWidth(line) > display.terminal.columns);
}

function screen({ host }: Display): string[] {
  if (!(host.renderer instanceof TuiAltScreen)) throw new Error("Fullscreen renderer expected.");
  host.renderer.renderNow();

  return host.renderer.getScreenLines().map(stripTerminalSequences);
}

function click(display: Display, row: number) {
  vi.setSystemTime(Date.now() + 1000);
  display.input(`\x1b[<0;5;${row + 1}M`);
  display.input(`\x1b[<0;5;${row + 1}m`);
}

async function lines(name: string, path: string) {
  const text = Array.from({ length: 40 }, (_, i) => `${i + 1} alpha value in ${name}\n`).join("");
  await writeFile(path, text);
}

it("groups exploration by scope, across native tools, and through normalised paths", async () => {
  const display = await displayHost("regular");
  const { faux, path, session } = display;
  await mkdir(path("src"));
  await mkdir(path("a/nested"), { recursive: true });
  await writeFile(path("a.ts"), "a\n");
  await writeFile(path("b.ts"), "b\n");
  await writeFile(path("src/c.ts"), "export const value = 1;\n");
  await lines("alpha", path("a/alpha.txt"));
  await lines("beta", path("a/beta.txt"));
  await mkdir(path("@scope"));
  await writeFile(path("@scope/c.ts"), "c\n");
  const read = (target: string) => fauxToolCall("read", { path: target, limit: 5 });
  const page = (target: string) => fauxToolCall("read", { path: target, offset: 15, limit: 2 });
  faux.setResponses([
    fauxAssistantMessage([
      fauxToolCall("ls", { path: path("") }),
      read(path("a.ts")),
      read(path("a.ts")),
      fauxToolCall("ls", { path: path("src") }),
      fauxToolCall("grep", { pattern: "value", path: path("src/./") }),
      read(path("src/c.ts")),
      read(path("src/missing.ts")),
      read(path("b.ts"))
    ]),
    fauxAssistantMessage("scopes done"),
    fauxAssistantMessage([
      fauxToolCall("ls", { path: "a/" }),
      fauxToolCall("grep", { pattern: "alpha", path: "a/", limit: 2 }),
      read(path("a/alpha.txt")),
      page(path("a/alpha.txt")),
      read(path("a/alpha.txt"))
    ]),
    fauxAssistantMessage("mixed done"),
    fauxAssistantMessage([
      fauxToolCall("ls", { path: "a/" }),
      fauxToolCall("grep", { pattern: "alpha", path: "./a/nested/../", limit: 2 }),
      read(path("a/alpha.txt")),
      page("./a/nested/../beta.txt")
    ]),
    fauxAssistantMessage("normalised done"),
    fauxAssistantMessage([fauxToolCall("ls", { path: "@scope" }), read("@scope/c.ts")]),
    fauxAssistantMessage("written done")
  ]);
  await session.prompt("scopes");
  await session.prompt("mixed");
  await session.prompt("normalised");
  await session.prompt("written");

  const outline = transcript(display).filter((line) => /^(• |  [├└] )/.test(line));
  expect(outline).toEqual([
    "• Explored .",
    "  ├ Listed .",
    "  ├ Read a.ts:1-5",
    "  └ Read a.ts:1-5",
    "• Explored src · 1 failed",
    "  ├ Listed .",
    "  ├ Searched value \u2014 .",
    "  ├ Read c.ts:1-5",
    "  └ Read failed missing.ts:1-5",
    "• Read b.ts:1-5",
    expect.stringMatching(/^• scopes done/),
    "• Explored a",
    "  ├ Listed .",
    "  ├ Searched alpha \u2014 .",
    "  ├ Read alpha.txt:1-5",
    "  ├ Read alpha.txt:15-16",
    "  └ Read alpha.txt:1-5",
    expect.stringMatching(/^• mixed done/),
    "• Explored a",
    "  ├ Listed .",
    "  ├ Searched alpha \u2014 .",
    "  ├ Read alpha.txt:1-5",
    "  └ Read beta.txt:15-16",
    expect.stringMatching(/^• normalised done/),
    "• Explored @scope",
    "  ├ Listed .",
    "  └ Read c.ts:1-5",
    expect.stringMatching(/^• written done/)
  ]);
});

it("opens and closes a run summary by clicks, from every control", async () => {
  const display = await displayHost("fullscreen");
  display.terminal.rows = 30;
  const { faux, path, session } = display;
  await writeFile(path("a.ts"), "a\n");
  faux.setResponses([
    fauxAssistantMessage([
      fauxToolCall("read", { path: path("a.ts") }),
      fauxToolCall("write", { path: path("s.txt"), content: "status: draft\n" }),
      fauxToolCall("edit", {
        path: path("s.txt"),
        edits: [{ oldText: "draft", newText: "final" }]
      })
    ]),
    fauxAssistantMessage("done")
  ]);
  await session.prompt("go");
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const row = (marker: string) => screen(display).findIndex((line) => line.startsWith(marker));

  const closed = () => {
    const shown = screen(display);
    expect(shown).toContainEqual(
      expect.stringMatching(/^▸ Read 1 file · created 1 file · edited 1 file +3 calls/)
    );
    expect(shown).toContain("  └ A s.txt  +2 -1  2 edits");
    expect(shown.filter((line) => line.startsWith("• "))).toEqual([
      expect.stringMatching(/^• done/)
    ]);
  };

  const open = () => {
    const shown = screen(display);
    expect(shown).toContainEqual(expect.stringMatching(/^▾ Read 1 file/));
    expect(shown.filter((line) => line.startsWith("• "))).toEqual([
      "• Read a.ts",
      "• Created s.txt",
      "• Edited s.txt",
      expect.stringMatching(/^• done/)
    ]);
    expect(shown).toContainEqual(expect.stringMatching(/^▴ collapse/));
  };

  closed();
  click(display, row("▸"));
  open();
  click(display, row("▾"));
  closed();
  click(display, row("▸"));
  open();
  click(display, row("▴ collapse"));
  closed();
  click(display, row("▸"));
  open();
});

it.skipIf(process.platform === "win32")(
  "cancels a running shell with Escape and stops its process",
  async () => {
    const display = await displayHost("fullscreen");
    display.terminal.rows = 30;
    const { faux, path, session } = display;
    const pidFile = path("pid");
    const script = `require("fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000);`;
    faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall("bash", { command: `"${process.execPath}" -e '${script}'` })
      ]),
      fauxAssistantMessage("done")
    ]);
    const run = session.prompt("go");
    const pid = await vi.waitFor(async () => Number(await readFile(pidFile, "utf8")), {
      timeout: STEP_TIMEOUT_MS
    });
    onTestFinished(() => {
      try {
        process.kill(pid, "SIGKILL");
      } catch {}
    });
    display.input("\x1b");

    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), {
      timeout: STEP_TIMEOUT_MS
    });
    await run;
    expect(screen(display)).toContainEqual(
      expect.stringMatching(/^▸ Ran 1 command \(1 cancelled\) +1 call/)
    );
  }
);

it.skipIf(process.platform === "win32")(
  "expands shell output from the saved file, or says the saved file is gone",
  async () => {
    const display = await displayHost("regular");
    const { faux, session } = display;
    const shell = (tag: string) =>
      fauxToolCall("bash", {
        command: `"${process.execPath}" -e 'console.log("HEAD-${tag}"); for (let i = 0; i < 3000; i++) console.log("line " + i)'`
      });
    faux.setResponses([
      fauxAssistantMessage([shell("ONE"), shell("TWO")]),
      fauxAssistantMessage("done")
    ]);
    await session.prompt("go");
    const saved = session.messages.flatMap((message) =>
      message.role === "toolResult" &&
      typeof message.details === "object" &&
      message.details !== null &&
      "fullOutputPath" in message.details &&
      typeof message.details.fullOutputPath === "string"
        ? [message.details.fullOutputPath]
        : []
    );
    expect(saved).toHaveLength(2);
    await rm(saved[1]!);

    display.input("\x0f");
    await vi.waitFor(
      () => {
        const shown = transcript(display);
        expect(shown).toContainEqual(expect.stringMatching(/^\s+└ HEAD-ONE$/));
        expect(shown).toContainEqual(
          expect.stringContaining("Saved output unavailable; showing retained output.")
        );
      },
      { timeout: STEP_TIMEOUT_MS }
    );
    const shown = transcript(display);
    expect(shown).toContainEqual(expect.stringContaining(`Saved output: ${saved[0]}`));
    expect(shown).not.toContainEqual(expect.stringMatching(/^\s+└ HEAD-TWO$/));
  }
);

const NAMED_FILES = [
  "space name.txt",
  "unicode-☃.txt",
  "this-is-a-deliberately-long-filename-for-wrapping-and-tree-connectors.txt"
];

it.each([30, 160])("keeps long and Unicode targets whole within %i columns", async (columns) => {
  const display = await displayHost("regular");
  display.terminal.columns = columns;
  const { faux, path, session } = display;
  await mkdir(path("a"));
  for (const name of NAMED_FILES) await lines(name, path(`a/${name}`));
  faux.setResponses([
    fauxAssistantMessage(
      NAMED_FILES.map((name) =>
        fauxToolCall("read", { path: path(`a/${name}`), offset: 15, limit: 2 })
      )
    ),
    fauxAssistantMessage("done")
  ]);
  await session.prompt("go");

  const shown = transcript(display);
  expect(overflowing(display, shown)).toEqual([]);
  const joined = shown.map((line) => line.replace(/^[\s│├└•]+/, "").trimEnd()).join("");
  for (const name of NAMED_FILES) expect(joined).toContain(`Read ${name}:15-16`);
});

it("shows an edit side by side at wide widths and unified at narrow ones", async () => {
  useStepPatchDeadline();
  const display = await displayHost("regular");
  const { faux, path, session } = display;
  await writeFile(path("example.ts"), "const rank = 1\ufe0f\u20e3;\n");
  faux.setResponses([
    fauxAssistantMessage([
      fauxToolCall("edit", {
        path: path("example.ts"),
        edits: [{ oldText: "rank = ", newText: "total = " }]
      })
    ]),
    fauxAssistantMessage("done")
  ]);
  await session.prompt("go");
  display.input("\x0f");
  const paired = (shown: string[]) =>
    shown.filter((line) => line.includes("const rank") && line.includes("const total"));

  display.terminal.columns = 160;
  const wide = transcript(display);
  expect(overflowing(display, wide)).toEqual([]);
  expect(paired(wide)).toHaveLength(1);

  display.terminal.columns = 80;
  const unified = transcript(display);
  expect(overflowing(display, unified)).toEqual([]);
  expect(paired(unified)).toEqual([]);
  expect(unified).toContainEqual(expect.stringContaining("const total"));
});

it("keeps exploration groups of the entries a compaction keeps", async () => {
  const display = await displayHost("regular");
  const { faux, path, session } = display;
  await writeFile(path("a.ts"), "a\n");
  await writeFile(path("b.ts"), "b\n");
  const read = (target: string) => fauxToolCall("read", { path: target, limit: 5 });
  const explore = (target: string) =>
    fauxAssistantMessage([fauxToolCall("ls", { path: path("") }), read(target), read(target)]);
  faux.setResponses([
    explore(path("a.ts")),
    fauxAssistantMessage("first done"),
    explore(path("b.ts")),
    fauxAssistantMessage("second done"),
    fauxAssistantMessage("history summary"),
    fauxAssistantMessage("turn prefix summary")
  ]);
  await session.prompt("first");
  await session.prompt("second");
  session.settingsManager.applyOverrides({ compaction: { keepRecentTokens: 60 } });
  await session.compact();

  const outline = transcript(display).filter((line) => /^(• |  [├└] )/.test(line));
  expect(outline).toEqual([
    expect.stringMatching(/^• first done/),
    "• Explored .",
    "  ├ Listed .",
    "  ├ Read b.ts:1-5",
    "  └ Read b.ts:1-5",
    expect.stringMatching(/^• second done/)
  ]);
});
