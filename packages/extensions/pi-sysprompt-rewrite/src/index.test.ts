import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
  fauxAssistantMessage,
  fauxProvider,
  getCurrentSystemPrompt,
  type Message
} from "@earendil-works/pi-ai";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { createSdkSession, createSdkWorkspace } from "@pi-mono/libs/validation/sdk-session";
import { expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import syspromptRewrite from "../index.ts";

const settings = (rules: unknown[]) => JSON.stringify({ "ext.pi-sysprompt-rewrite": { rules } });

const PI_ENV_BULLET =
  "- You can inspect PI_* environment variables for current model and session details.";

const readmeConfigSchema = z.object({
  "ext.pi-sysprompt-rewrite": z.object({
    rules: z.tuple([z.object({ replace: z.string() }), z.object({ replace: z.string() })]),
    piDocsCollapse: z.object({ enabled: z.literal(true), fileName: z.literal("pi-docs.md") })
  })
});

async function readmeExample() {
  const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
  const jsonc = /^```jsonc\n([\s\S]*?)^```$/m.exec(readme)?.[1] ?? "";
  const json = jsonc
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("//"))
    .join("\n");
  const config = readmeConfigSchema.parse(JSON.parse(json));
  const diff = /^```diff\n- (.*)\n\+ (.*)\n```$/m.exec(readme);
  const pointer = /^```text\n<docs>\n(.*)\n<\/docs>\n```$/m.exec(readme)?.[1] ?? "";

  return {
    settings: json,
    rewrites: [
      [diff?.[1], diff?.[2]],
      [
        expect.stringMatching(/^- When asked about: /),
        config["ext.pi-sysprompt-rewrite"].rules[1].replace
      ]
    ],
    pointer: (docsFile: string, hint: boolean) => {
      const [line = "", piEnvHint = ""] = pointer.split(/(?<=harness\.) /);

      return (hint ? `${line} ${piEnvHint}` : line).replace("/tmp/pi-docs.md", docsFile);
    }
  };
}

async function collapseWorkspaceWithOwnTmpdir() {
  const workspace = await createSdkWorkspace("pi-sysprompt-rewrite-test-");
  const temporary = join(workspace.directory, "tmp");
  vi.stubEnv("TMPDIR", temporary);
  vi.stubEnv("TMP", temporary);
  vi.stubEnv("TEMP", temporary);
  await mkdir(join(workspace.cwd, ".pi"));

  return { ...workspace, docsFile: join(temporary, "pi-docs.md") };
}

function recordSystemPrompts(count: number) {
  const prompts: string[] = [];
  const faux = fauxProvider({ provider: "faux", models: [{ id: "test" }] });
  faux.setResponses(
    Array.from({ length: count }, () => (context: { messages: Message[] }) => {
      prompts.push(getCurrentSystemPrompt(context.messages));

      return fauxAssistantMessage("Offline response");
    })
  );

  return { faux, prompts };
}

const savedSystemPrompt = (session: AgentSession) =>
  getCurrentSystemPrompt(
    session.sessionManager
      .getBranch()
      .flatMap((entry) =>
        entry.type === "message" && entry.message.role === "system" ? [entry.message] : []
      )
  );

const section = (prompt: string | undefined, name: string) =>
  new RegExp(`^<${name}>\\n([\\s\\S]*?)\\n</${name}>$`, "m").exec(prompt ?? "")?.[1];

function changedLines(before: string | undefined, after: string | undefined) {
  const beforeLines = (before ?? "").split("\n");
  const afterLines = (after ?? "").split("\n");
  expect(afterLines).toHaveLength(beforeLines.length);

  return beforeLines.flatMap((line, index) =>
    line === afterLines[index] ? [] : [[line, afterLines[index]]]
  );
}

it("rewrites prompt sections and later section patches from global rules only, without changing the saved session", async () => {
  const workspace = await createSdkWorkspace("pi-sysprompt-rewrite-test-");
  const { cwd, agentDir } = workspace;
  await mkdir(join(cwd, ".pi"));
  await writeFile(
    join(agentDir, "settings.json"),
    settings([
      { match: "^MARK-(\\d)$", replace: "SEEN-$1", sections: ["note"] },
      { match: "SEEN-", replace: "CHAINED-" }
    ])
  );
  await writeFile(
    join(cwd, ".pi", "settings.json"),
    settings([{ match: "\\d", replace: "PROJECT" }])
  );

  const requests: string[] = [];
  const faux = fauxProvider({ provider: "faux", models: [{ id: "test" }] });
  faux.setResponses(
    Array.from({ length: 2 }, () => (context: { messages: { role: string }[] }) => {
      requests.push(getCurrentSystemPrompt(context.messages));

      return fauxAssistantMessage("Offline response");
    })
  );
  let turn = 0;
  const { session, errors } = await createSdkSession(workspace, {
    extensions: [
      (pi) => {
        pi.on("before_agent_start", (event) => {
          turn += 1;
          event.systemPromptOptions.sections.note = `MARK-${turn}`;
          event.systemPromptOptions.sections.other = "MARK-9";
        });
      },
      syspromptRewrite
    ],
    provider: faux.provider,
    model: faux.models[0],
    projectTrusted: true,
    mode: "rpc"
  });

  await session.prompt("first");
  await session.prompt("second");

  expect(requests).toHaveLength(2);
  expect(requests[0]).toContain("<note>\nCHAINED-1\n</note>");
  expect(requests[1]).toContain("<note>\nCHAINED-2\n</note>");
  expect(requests[1]).toContain("<other>\nMARK-9\n</other>");

  const saved = session.sessionManager
    .getBranch()
    .flatMap((entry) =>
      entry.type === "message" && entry.message.role === "system"
        ? [entry.message.sections?.note]
        : []
    );
  expect(saved).toEqual(["<note>\nMARK-1\n</note>", "<note>\nMARK-2\n</note>"]);
  expect(errors).toEqual([]);
});

it("applies the README example to Pi's docs lines only when a trusted project turns the docs collapse off", async () => {
  const workspace = await collapseWorkspaceWithOwnTmpdir();
  const { cwd, agentDir, docsFile } = workspace;
  const example = await readmeExample();
  await writeFile(join(agentDir, "settings.json"), example.settings);
  await writeFile(
    join(cwd, ".pi", "settings.json"),
    JSON.stringify({ "ext.pi-sysprompt-rewrite": { piDocsCollapse: { enabled: false } } })
  );
  await writeFile(join(cwd, "AGENTS.md"), "PROJECT INSTRUCTIONS");
  await mkdir(join(workspace.directory, "skills", "demo"), { recursive: true });
  await writeFile(
    join(workspace.directory, "skills", "demo", "SKILL.md"),
    "---\nname: demo\ndescription: DEMO SKILL\n---\n"
  );

  const { faux, prompts } = recordSystemPrompts(1);
  const { session } = await createSdkSession(workspace, {
    extensions: [
      (pi) => {
        pi.on("resources_discover", () => ({ skillPaths: [join(workspace.directory, "skills")] }));
      },
      syspromptRewrite
    ],
    provider: faux.provider,
    model: faux.models[0],
    projectTrusted: true,
    contextFiles: true,
    tools: "default",
    mode: "rpc"
  });

  await session.prompt("first");

  const original = savedSystemPrompt(session);
  expect(original).toContain("PROJECT INSTRUCTIONS");
  expect(original).toContain("DEMO SKILL");
  expect(changedLines(original, prompts[0])).toEqual(example.rewrites);
  await expect(readFile(docsFile, "utf8")).rejects.toThrow();
});

it("collapses the docs section in an untrusted project that turns it off, and drops the PI_* hint when bash goes away", async () => {
  const workspace = await collapseWorkspaceWithOwnTmpdir();
  const { cwd, agentDir, docsFile } = workspace;
  const example = await readmeExample();
  await writeFile(join(agentDir, "settings.json"), example.settings);
  await writeFile(
    join(cwd, ".pi", "settings.json"),
    JSON.stringify({ "ext.pi-sysprompt-rewrite": { piDocsCollapse: { enabled: false } } })
  );

  const { faux, prompts } = recordSystemPrompts(2);
  const { session } = await createSdkSession(workspace, {
    extensions: [syspromptRewrite],
    provider: faux.provider,
    model: faux.models[0],
    projectTrusted: false,
    tools: "default",
    mode: "rpc"
  });

  await session.prompt("first");
  const original = savedSystemPrompt(session);
  expect(section(original, "rules")?.split("\n")).toContain(PI_ENV_BULLET);
  expect(section(prompts[0], "docs")).toBe(example.pointer(docsFile, true));
  expect(section(prompts[0], "rules")).toBe(
    section(original, "rules")
      ?.split("\n")
      .filter((line) => line !== PI_ENV_BULLET)
      .join("\n")
  );
  expect(changedLines(section(original, "docs"), await readFile(docsFile, "utf8"))).toEqual(
    example.rewrites
  );

  session.setActiveToolsByName(["read", "edit", "write"]);
  await session.prompt("second");
  expect(section(prompts[1], "docs")).toBe(example.pointer(docsFile, false));
  expect(section(prompts[1], "rules")).not.toContain("PI_*");
  expect(section(savedSystemPrompt(session), "docs")).toBe(section(original, "docs"));
});

it("keeps Pi's docs section in every request when a directory sits at the docs file's path", async () => {
  const workspace = await collapseWorkspaceWithOwnTmpdir();
  const { agentDir, docsFile } = workspace;
  const example = await readmeExample();
  await writeFile(join(agentDir, "settings.json"), example.settings);
  await mkdir(docsFile);

  const notify = vi.fn();
  const { faux, prompts } = recordSystemPrompts(2);
  const { session } = await createSdkSession(workspace, {
    extensions: [syspromptRewrite],
    provider: faux.provider,
    model: faux.models[0],
    tools: "default",
    mode: "rpc",
    ui: { notify }
  });

  await session.prompt("first");
  await session.prompt("second");

  const original = savedSystemPrompt(session);
  expect(prompts).toHaveLength(2);

  for (const prompt of prompts) {
    expect(changedLines(original, prompt)).toEqual(example.rewrites);
  }

  expect(notify.mock.calls).toEqual([
    [expect.stringContaining("piDocsCollapse disabled"), "warning"]
  ]);
});
