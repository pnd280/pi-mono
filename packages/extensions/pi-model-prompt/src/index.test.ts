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
const claudeAddendum = addendum("BASE-APPEND\n\nANT-APPEND\n\nSHARED-APPEND");
const settings = (rules: unknown[]) => JSON.stringify({ "ext.pi-model-prompt": { rules } });

it("selects each model's first global append rule after other append text and sanitises file warnings", async () => {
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
  await write("fallback.md", "FALLBACK-APPEND");
  await write(
    "settings.json",
    settings([
      { match: "^faux/claude-" },
      { match: "^faux/claude-", append: ["ant.md", "shared.md"] },
      { match: "^faux/gpt-", append: [] },
      { match: ".", append: ["fallback.md"] }
    ])
  );

  const requests: string[] = [];
  const faux = fauxProvider({
    provider: "faux",
    models: [{ id: "claude-test" }, { id: "gpt-test" }]
  });
  faux.setResponses(
    Array.from({ length: 7 }, (): FauxResponseFactory => (context) => {
      requests.push(getCurrentSystemPrompt(context.messages));

      return fauxAssistantMessage("Offline response");
    })
  );
  const [claude, gpt] = faux.models;
  const notify = vi.fn<ExtensionContext["ui"]["notify"]>();
  let earlierAppend: string | undefined;
  const { session, errors } = await createSdkSession(workspace, {
    extensions: [
      (pi) => {
        pi.on("before_agent_start", (event) => {
          if (earlierAppend !== undefined)
            event.systemPromptOptions.appendSystemPrompt = earlierAppend;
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
  expect(requests[0]).toContain(claudeAddendum);

  earlierAppend = "EXPLICIT-APPEND";
  await session.prompt("claude after earlier-extension text");
  expect(requests[1]).toContain(addendum("EXPLICIT-APPEND\n\nANT-APPEND\n\nSHARED-APPEND"));

  earlierAppend = "";
  await session.prompt("claude after empty append text");
  expect(requests[2]).toContain(addendum("ANT-APPEND\n\nSHARED-APPEND"));

  earlierAppend = undefined;
  await session.setModel(gpt!);
  await session.prompt("gpt");
  expect(requests[3]).toContain(addendum("BASE-APPEND"));

  await write("ant.md", "ANT-RELOADED");
  await write(
    "settings.json",
    settings([
      { match: "gpt", append: ["ant.md"] },
      { match: "unused", append: ["missing\x1b]52;c;Zml4dHVyZQ==\x07.md"] }
    ])
  );
  await session.setModel(claude);
  await session.prompt("claude before reload");
  expect(requests[4]).toContain(claudeAddendum);
  expect(notify).not.toHaveBeenCalled();

  await session.reload();
  await session.prompt("claude after reload");
  expect(requests[5]).toContain(addendum("BASE-APPEND"));

  await session.setModel(gpt!);
  await session.prompt("gpt after reload");
  expect(requests[6]).toContain(addendum("BASE-APPEND\n\nANT-RELOADED"));

  expect(notify).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining(join(agentDir, "missing.md")),
    "warning"
  );
  const [warning] = notify.mock.calls[0]!;
  expect(warning).not.toContain("\x1b");
  expect(warning).not.toContain("\x07");
  expect(errors).toEqual([]);
});
