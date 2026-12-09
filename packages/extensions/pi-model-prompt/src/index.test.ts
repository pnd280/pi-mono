import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
  fauxAssistantMessage,
  fauxProvider,
  getCurrentSystemPrompt,
  type FauxResponseFactory
} from "@earendil-works/pi-ai";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { createSdkSession, createSdkWorkspace } from "@pi-mono/libs/validation/sdk-session";
import { expect, it, vi } from "vite-plus/test";

import modelPrompt from "../index.ts";

const addendum = (text: string) => `<addendum>\n${text}\n</addendum>`;
const settings = (rules: unknown[]) => JSON.stringify({ "ext.pi-model-prompt": { rules } });

it("selects each model's first global append rule after other append text, ignores project rules, and sanitises warnings", async () => {
  const workspace = await createSdkWorkspace("pi-model-prompt-test-");
  const { cwd, agentDir } = workspace;
  await mkdir(join(cwd, ".pi"));
  await writeFile(join(cwd, ".pi", "ant.md"), "PROJECT-APPEND");
  await writeFile(
    join(cwd, ".pi", "settings.json"),
    settings([{ match: ".", append: ["ant.md"] }])
  );

  const write = (name: string, text: string) => writeFile(join(agentDir, name), text);
  await write("APPEND_SYSTEM.md", "BASE-APPEND");
  await write("ant.md", "\uFEFFANT-APPEND");
  await write("shared.md", "SHARED-APPEND");
  await write("later.md", "LATER-APPEND");
  await write(
    "settings.json",
    settings([
      { match: "^faux/claude-" },
      { match: "^faux/claude-", append: ["ant.md", "shared.md"] },
      { match: "claude", append: ["later.md"] },
      { match: "unused", "SENTINEL-KEY": "SENTINEL-VALUE" },
      { match: "(SENTINEL-REGEX", append: ["later.md"] },
      { match: "unused", append: ["missing\x1b]52;c;Zml4dHVyZQ==\x07.md"] }
    ])
  );

  const requests: string[] = [];
  const faux = fauxProvider({
    provider: "faux",
    models: [{ id: "claude-test" }, { id: "gpt-test" }]
  });
  faux.setResponses(
    Array.from({ length: 3 }, (): FauxResponseFactory => (context) => {
      requests.push(getCurrentSystemPrompt(context.messages));

      return fauxAssistantMessage("Offline response");
    })
  );
  const [claude, gpt] = faux.models;
  const notify = vi.fn<ExtensionContext["ui"]["notify"]>();
  const upstream: { text?: string } = {};
  const { session, errors } = await createSdkSession(workspace, {
    extensions: [
      (pi) => {
        pi.on("before_agent_start", (event) => {
          if (upstream.text !== undefined)
            event.systemPromptOptions.appendSystemPrompt = upstream.text;
        });
      },
      modelPrompt
    ],
    provider: faux.provider,
    model: claude,
    projectTrusted: true,
    mode: "rpc",
    ui: { notify }
  });

  await session.prompt("claude");
  expect(requests[0]).toContain(addendum("BASE-APPEND\n\nANT-APPEND\n\nSHARED-APPEND"));
  expect(requests[0]).not.toContain("LATER-APPEND");
  expect(requests[0]).not.toContain("PROJECT-APPEND");

  await session.setModel(gpt!);
  await session.prompt("gpt");
  expect(requests[1]).toContain(addendum("BASE-APPEND"));

  for (const absent of ["ANT-APPEND", "LATER-APPEND", "PROJECT-APPEND"]) {
    expect(requests[1]).not.toContain(absent);
  }

  const warnings = notify.mock.calls.map(([message]) => message);
  expect(warnings).toEqual([
    expect.stringContaining("rules[3]"),
    expect.stringMatching(/rules\[4\].*regular expression/),
    expect.stringContaining(join(agentDir, "missing.md"))
  ]);
  expect(notify.mock.calls.map(([, level]) => level)).toEqual(["warning", "warning", "warning"]);

  for (const warning of warnings) {
    expect(warning).not.toContain("SENTINEL");
    expect(warning).not.toContain("\x1b");
    expect(warning).not.toContain("\x07");
  }

  await write("ant.md", "ANT-RELOADED");
  await write("settings.json", settings([{ match: "gpt", append: ["ant.md"] }]));
  await session.reload();
  upstream.text = "EXPLICIT-APPEND";
  await session.prompt("gpt after reload");
  expect(requests[2]).toContain(addendum("EXPLICIT-APPEND\n\nANT-RELOADED"));
  expect(requests[2]).not.toContain("BASE-APPEND");
  expect(errors).toEqual([]);
});
