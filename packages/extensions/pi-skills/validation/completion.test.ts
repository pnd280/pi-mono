import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { stripTerminalSequences, type Component } from "@earendil-works/pi-tui";
import { hostFixture } from "@pi-mono/libs/validation/interactive-host";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import skills from "../index.ts";

type PendingCompletion = {
  autocompleteDebounceTimer: ReturnType<typeof setTimeout> | undefined;
  autocompleteRequestTask: Promise<void> | undefined;
};

type CompletionHost = Awaited<ReturnType<typeof hostFixture>>["host"] & {
  defaultEditor: { onSubmit?: (text: string) => void };
  editor: Component & PendingCompletion;
  fdPath: string | undefined;
};

const enter = "\r";
const tab = "\t";
const newLine = "\n";
const backspace = "\x7f";
const down = "\x1b[B";
const closeSlashTriggeredPicker = "\x1b";

async function completionHost() {
  const names = ["review", "release", "notes"];
  const fixture = await hostFixture([
    (pi) => {
      pi.registerCommand("fixture", {
        description: "Fixture command",
        handler: async () => {}
      });

      pi.on("session_start", (_event, ctx) => {
        const item = { value: "#fixture", label: "#fixture" };
        ctx.ui.addAutocompleteProvider((current) => ({
          triggerCharacters: ["#"],
          getSuggestions: async (lines, line, col, options) => {
            const prefix = lines[line]?.slice(0, col).match(/(?:^|\s)(#[^\s]*)$/u)?.[1];

            return prefix
              ? { prefix, items: [item] }
              : current.getSuggestions(lines, line, col, options);
          },
          applyCompletion: (lines, line, col, selected, prefix) =>
            current.applyCompletion(lines, line, col, selected, prefix),
          shouldTriggerFileCompletion: (lines, line, col) =>
            current.shouldTriggerFileCompletion?.(lines, line, col) ?? true
        }));
      });
    },
    (pi) => {
      pi.on("resources_discover", (event) => ({
        skillPaths: names.map((name) => join(event.cwd, "skills", `${name}.md`))
      }));
    },
    skills
  ]);
  onTestFinished(fixture.dispose);
  const { directory, terminal } = fixture;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- hostFixture types only shared InteractiveMode fields.
  const host = fixture.host as CompletionHost;
  await mkdir(join(directory, "skills"));
  for (const name of names)
    await writeFile(
      join(directory, "skills", `${name}.md`),
      `---\nname: ${name}\ndescription: Offline ${name} skill\n---\nBody\n`
    );
  await writeFile(join(directory, "sample.txt"), "Attachment fixture\n");
  const directoryNamedLikeWordBeforeSlash = join(directory, "and");
  await mkdir(directoryNamedLikeWordBeforeSlash);
  await writeFile(join(directoryNamedLikeWordBeforeSlash, "or.txt"), "");
  const fdListingSampleFile = join(directory, "fd");
  await writeFile(fdListingSampleFile, "#!/bin/sh\nprintf 'sample.txt\\n'\n");
  await chmod(fdListingSampleFile, 0o755);
  host.fdPath = fdListingSampleFile;

  const submitted: string[] = [];
  host.defaultEditor.onSubmit = (text) => submitted.push(text);
  const start = vi.spyOn(host.renderer.terminal, "start");
  await fixture.bind();
  host.renderer.setFocus(host.editor);
  host.renderer.start();
  const input = start.mock.calls[0]![0];
  const pending = host.editor;
  expect(
    Object.keys(pending),
    "settled() waits on these private editor fields; follow a rename rather than dropping the wait, or 'no list open' assertions pass on broken code"
  ).toEqual(expect.arrayContaining(["autocompleteDebounceTimer", "autocompleteRequestTask"]));

  const settled = () =>
    vi.waitFor(
      async () => {
        const task = pending.autocompleteRequestTask;
        await task;
        if (
          pending.autocompleteDebounceTimer !== undefined ||
          task !== pending.autocompleteRequestTask
        )
          throw new Error("Completion is still pending.");
      },
      { interval: 1, timeout: STEP_TIMEOUT_MS }
    );

  async function press(...keys: string[]) {
    for (const key of keys) {
      input(key);
      await settled();
    }
  }

  return {
    directory,
    submitted,
    text: () => fixture.ui.getEditorText(),
    clear: () => fixture.ui.setEditorText(""),
    press,
    type: (text: string) => press(...text.split("")),
    picker() {
      const rows = host.editorContainer
        .render(terminal.columns)
        .map((line) => stripTerminalSequences(line).trimEnd());
      const rowsBelowBottomBorder = rows.reverse().findIndex((line) => /^─+$/u.test(line));

      return rows.slice(0, rowsBelowBottomBorder).reverse().join("\n");
    }
  };
}

const usesShellFd = it.skipIf(process.platform === "win32");

it("opens skill-only completion at a mid-prompt or later-line / and Tab after /skill:, and accepts with Enter or Tab without submitting", async () => {
  const pi = await completionHost();

  await pi.type("/skill:re");
  expect(pi.picker()).toMatch(/^→ skill:review .*\n {2}skill:release .*$/u);
  await pi.press(enter);
  expect(pi.submitted).toEqual([]);

  await pi.type("Use /");
  expect(pi.picker()).toMatch(/^→ skill:review .*\n {2}skill:release .*\n {2}skill:notes .*$/u);
  await pi.type("re");
  expect(pi.picker()).toMatch(/^→ skill:review .*\n {2}skill:release .*$/u);
  await pi.press(enter);
  expect(pi.picker()).toBe("");

  await pi.press(newLine);
  await pi.type("/re");
  expect(pi.picker()).toMatch(/^→ skill:review .*\n {2}skill:release .*$/u);
  await pi.press(down, tab);

  await pi.press(newLine);
  await pi.type("Use /skill:re");
  await pi.press(closeSlashTriggeredPicker);
  expect(pi.picker()).toBe("");
  await pi.press(tab);
  expect(pi.picker()).toMatch(/^→ skill:review .*\n {2}skill:release .*$/u);
  await pi.press(enter);

  await pi.press(newLine);
  await pi.type("/skill:rel");
  await pi.press(closeSlashTriggeredPicker, tab);

  expect(pi.text()).toBe(
    "/skill:review Use /skill:review \n/skill:release \nUse /skill:review \n/skill:release "
  );
  expect(pi.picker()).toBe("");
  expect(pi.submitted).toEqual([]);
});

usesShellFd(
  "closes skill completion without a file list and leaves Tab path completion to Pi",
  async () => {
    const pi = await completionHost();

    for (const keys of [["and/or"], ["Use /", " "], ["Use /", backspace]]) {
      pi.clear();
      for (const key of keys) await pi.type(key);
      expect(pi.picker(), keys.join("")).toBe("");
    }

    pi.clear();
    await pi.type(`Use ${pi.directory}/sam`);
    await pi.press(tab);
    expect(pi.text()).toBe(`Use ${pi.directory}/sample.txt`);
  }
);

usesShellFd("keeps file, attachment, command, and other extensions' completion", async () => {
  const pi = await completionHost();

  const complete = async (typed: string, picker: RegExp | undefined, completed: string) => {
    pi.clear();
    await pi.type(typed);

    if (picker) expect(pi.picker(), typed).toMatch(picker);
    await pi.press(tab);
    expect(pi.text(), typed).toBe(completed);
  };

  await complete("./sam", undefined, "./sample.txt");
  await complete("@sam", /^→ sample\.txt\b/u, "@sample.txt ");
  await complete("/sett", /^→ settings\b/u, "/settings ");
  await complete("/fix", /^→ fixture\b/u, "/fixture ");
  await complete("#fi", /^→ #fixture$/u, "#fixture");
});
