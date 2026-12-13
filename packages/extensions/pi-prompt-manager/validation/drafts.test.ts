import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { fauxProvider } from "@earendil-works/pi-ai";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { hostFixture } from "@pi-mono/libs/validation/interactive-host";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { z } from "zod";

import { createPromptManager } from "../src/index.ts";
import { resolveDirectoryScope } from "../src/private-files/privacy.ts";

const keys = {
  save: "\x1b[115;6u",
  history: "\x12",
  copy: "\x03",
  enter: "\r",
  tab: "\t",
  delete: "\x1b[3~",
  escape: "\x1b"
};

const storedDocument = z.object({ entries: z.array(z.object({ text: z.string() })) });

const onlyAlphaSelected = /^(?![\s\S]*beta other)[\s\S]*→ \S+ +alpha draft/;

it("saves, finds, copies, restores, and deletes a draft, and a failed save keeps the editor", async () => {
  const copied: string[] = [];
  const fixture = await hostFixture([
    createPromptManager(async (text) => {
      copied.push(text);
    })
  ]);
  onTestFinished(fixture.dispose);
  const { host, session, ui, terminal } = fixture;
  const faux = fauxProvider();
  session.modelRuntime.registerNativeProvider(faux.provider);
  await session.setModel(faux.getModel());

  const { send: input } = await fixture.start({ submit: true });

  const type = (text: string) => {
    for (const key of text) input(key);
  };

  const screen = () => {
    host.renderer.renderNow();

    return host.ui.render(terminal.columns).map(stripTerminalSequences).join("\n");
  };

  const waitFor = (check: () => void) =>
    vi.waitFor(check, { interval: 10, timeout: STEP_TIMEOUT_MS });
  const storage = join(
    fixture.agentDir,
    "pi-prompt-manager",
    (await resolveDirectoryScope(fixture.directory)).key
  );
  const drafts = join(storage, "drafts.json");
  const storedDrafts = async () =>
    storedDocument
      .parse(JSON.parse(await readFile(drafts, "utf8")))
      .entries.map(({ text }) => text);

  type("beta other");
  input(keys.save);
  await waitFor(() => expect(ui.getEditorText()).toBe(""));
  expect(screen()).toContain("Draft saved.");
  const saved = await readFile(drafts);

  await writeFile(drafts, "{");
  type("alpha draft");
  input(keys.save);
  await waitFor(() => expect(screen()).toContain("invalid UTF-8 or JSON"));
  expect(ui.getEditorText()).toBe("alpha draft");

  await writeFile(drafts, saved);
  input(keys.save);
  await waitFor(() => expect(ui.getEditorText()).toBe(""));
  expect(await storedDrafts()).toEqual(["alpha draft", "beta other"]);

  type("/prompts drafts");
  input(keys.enter);
  await waitFor(() => expect(screen()).toContain("beta other"));
  type("alpha");
  await waitFor(() => expect(screen()).toMatch(onlyAlphaSelected));
  input(keys.copy);
  await waitFor(() => expect(copied).toEqual(["alpha draft"]));
  input(keys.enter);
  await waitFor(() => expect(ui.getEditorText()).toBe("alpha draft"));
  expect(await storedDrafts()).toEqual(["alpha draft", "beta other"]);

  input(keys.history);
  await waitFor(() => expect(screen()).toContain("History"));
  input(keys.tab);
  type("alpha");
  await waitFor(() => expect(screen()).toMatch(onlyAlphaSelected));
  input(keys.delete);
  input(keys.delete);
  await waitFor(() => expect(screen()).toContain("Entry deleted."));
  expect(await storedDrafts()).toEqual(["beta other"]);
  input(keys.escape);
  expect(ui.getEditorText()).toBe("alpha draft");
  expect(session.messages.filter((message) => message.role === "user")).toEqual([]);
});
