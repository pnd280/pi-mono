import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it, onTestFinished } from "vite-plus/test";

import { loadModelPromptSnapshot } from "./model-prompt.ts";

async function agentDir() {
  const directory = await mkdtemp(join(tmpdir(), "pi-model-prompt-snapshot-"));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));

  return directory;
}

const withRules = (rules: unknown) => JSON.stringify({ "ext.pi-model-prompt": { rules } });

it("does not echo supplied settings keys or values in validation warnings", async () => {
  const directory = await agentDir();
  const privateKey = "PRIVATE-SETTING\n\u001b[31m";
  const privateValue = "PRIVATE-VALUE\n\u001b[32m";

  for (const settings of [
    withRules([{ match: "claude", [privateKey]: privateValue }]),
    withRules([{ match: `(${privateValue}` }]),
    JSON.stringify({ "ext.pi-model-prompt": { [privateKey]: privateValue } })
  ]) {
    await writeFile(join(directory, "settings.json"), settings);
    const { warnings } = loadModelPromptSnapshot(directory);

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).not.toContain("PRIVATE-SETTING");
    expect(warnings[0]).not.toContain("PRIVATE-VALUE");
    expect(warnings[0]).not.toContain("\u001b");
  }
});

it("adds nothing for failed first selections without falling through to later rules", async () => {
  const directory = await agentDir();
  await writeFile(join(directory, "a.md"), "A");
  await mkdir(join(directory, "dir.md"));
  await writeFile(
    join(directory, "settings.json"),
    withRules([
      { match: "^missing$", append: ["a.md", "missing.md"] },
      { match: "^directory$", append: ["a.md", "dir.md"] },
      { match: ".", append: ["a.md"] }
    ])
  );
  const snapshot = loadModelPromptSnapshot(directory);

  expect(snapshot.appendTextFor("missing")).toBeUndefined();
  expect(snapshot.appendTextFor("directory")).toBeUndefined();
});
