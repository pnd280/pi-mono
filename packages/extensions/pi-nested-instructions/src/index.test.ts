import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  contentText,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  getCurrentSystemPrompt,
  type AssistantMessage,
  type Context
} from "@earendil-works/pi-ai";
import { createSdkSession, createSdkWorkspace } from "@pi-mono/libs/validation/sdk-session";
import { expect, it } from "vite-plus/test";

import nestedInstructions from "../index.ts";
import { listingType } from "./messages.ts";

async function nestedWorkspace() {
  const workspace = await createSdkWorkspace("pi-nested-instructions-");

  const write = async (name: string, content: string) => {
    const file = path.join(workspace.cwd, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  };

  const skill = (name: string, dir = "pkg") =>
    write(
      `${dir}/.agents/skills/${name}/SKILL.md`,
      `---\nname: ${name}\ndescription: NESTED ${name.toUpperCase()} SKILL\n---\n${name.toUpperCase()} SKILL BODY\n`
    );

  return { workspace, write, skill };
}

function recordRequests(steps: AssistantMessage[]) {
  const faux = fauxProvider({ provider: "faux", models: [{ id: "nested-test" }] });
  const requests: Context[] = [];
  faux.setResponses(
    steps.map((step) => (context: Context) => {
      requests.push(structuredClone(context));

      return step;
    })
  );

  return { faux, requests };
}

const nonSystemTexts = (context: Context | undefined) =>
  (context?.messages ?? []).flatMap((message) =>
    message.role === "user" || message.role === "toolResult" ? [contentText(message.content)] : []
  );

it("registers nested skills before the first prompt, lists them after the notice, and refreshes both at reload in a trusted project", async () => {
  const { workspace, write, skill } = await nestedWorkspace();
  await write("@pkg/AGENTS.md", "OLD PKG RULES");
  await write("@pkg/deep/file.ts", "source");
  await skill("demo", "@pkg");

  const { faux, requests } = recordRequests([
    fauxAssistantMessage("loaded"),
    fauxAssistantMessage([fauxToolCall("read", { path: "@pkg/deep/file.ts" }, { id: "a" })]),
    fauxAssistantMessage("read"),
    fauxAssistantMessage("refreshed")
  ]);
  const { session, errors } = await createSdkSession(workspace, {
    extensions: [nestedInstructions],
    provider: faux.provider,
    model: faux.models[0],
    projectTrusted: true,
    contextFiles: true,
    tools: ["read"],
    mode: "print"
  });

  await session.prompt("/skill:demo");
  expect(nonSystemTexts(requests[0]).at(-1)).toContain("DEMO SKILL BODY");
  expect(getCurrentSystemPrompt(requests[0]?.messages ?? [])).not.toContain("NESTED DEMO SKILL");

  await session.prompt("Read a nested file");
  const afterRead = nonSystemTexts(requests[2]);
  const afterPrompt = afterRead.slice(afterRead.indexOf("Read a nested file") + 1);
  expect(afterPrompt).toHaveLength(3);
  expect(afterPrompt[0]).toBe("source");
  expect(afterPrompt[1]).toContain(
    '<project_instructions path="@pkg/AGENTS.md">\nOLD PKG RULES\n</project_instructions>'
  );
  expect(afterPrompt[2]).toMatch(/<name>demo<\/name>\n\s*<description>NESTED DEMO SKILL</);
  expect(getCurrentSystemPrompt(requests[2]?.messages ?? [])).not.toContain("NESTED DEMO SKILL");

  await write("@pkg/AGENTS.md", "NEW PKG RULES");
  await skill("extra", "@pkg");
  await session.reload();
  await session.prompt("Continue");
  const afterReload = nonSystemTexts(requests[3]).slice(afterRead.length);
  expect(afterReload).toHaveLength(3);
  expect(afterReload[0]).toContain(
    "the instruction files in @pkg changed. This file replaces the earlier instructions"
  );
  expect(afterReload[0]).toContain(
    '<project_instructions path="@pkg/AGENTS.md">\nNEW PKG RULES\n</project_instructions>'
  );
  expect(afterReload[1]).toContain("the skills in @pkg changed. This list replaces");
  expect(afterReload[1]).toMatch(/<name>demo<\/name>[\s\S]*<name>extra<\/name>/);
  expect(afterReload[2]).toBe("Continue");
  expect(errors).toEqual([]);
});

it("registers and lists no nested skill in an untrusted project", async () => {
  const { workspace, write, skill } = await nestedWorkspace();
  await write("pkg/AGENTS.md", "AUTO PARENT RULES");
  await write("pkg/deep/file.ts", "source");
  await skill("deploy");

  let commands: unknown[] | undefined;
  const { faux, requests } = recordRequests([
    fauxAssistantMessage([fauxToolCall("read", { path: "pkg/deep/file.ts" }, { id: "a" })]),
    fauxAssistantMessage("done")
  ]);
  const { session, errors } = await createSdkSession(workspace, {
    extensions: [
      (pi) => {
        pi.on("input", () => {
          commands = pi.getCommands().filter((command) => command.source === "skill");
        });
      },
      nestedInstructions
    ],
    provider: faux.provider,
    model: faux.models[0],
    projectTrusted: false,
    contextFiles: true,
    tools: ["read"],
    mode: "print"
  });

  await session.prompt("Read a nested file");
  expect(errors).toEqual([]);
  expect(commands).toEqual([]);
  expect(
    session.sessionManager
      .getBranch()
      .filter((entry) => entry.type === "custom_message" && entry.customType === listingType)
  ).toEqual([]);
  const request = JSON.stringify(requests[1]?.messages);
  expect(request).toContain("AUTO PARENT RULES");
  expect(request).not.toContain("NESTED DEPLOY SKILL");
});
