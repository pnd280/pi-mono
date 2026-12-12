import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { createSdkSession, createSdkWorkspace } from "@pi-mono/libs/validation/sdk-session";
import { expect, it } from "vite-plus/test";

import nestedInstructions from "../index.ts";
import { listingType } from "./messages.ts";

it("registers and lists no nested skill in an untrusted project", async () => {
  const workspace = await createSdkWorkspace("pi-nested-instructions-");
  const { cwd } = workspace;

  const write = async (name: string, content: string) => {
    const file = path.join(cwd, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  };

  await write("pkg/AGENTS.md", "AUTO PARENT RULES");
  await write("pkg/deep/file.ts", "source");
  await write(
    "pkg/.agents/skills/deploy/SKILL.md",
    "---\nname: deploy\ndescription: NESTED DEPLOY SKILL\n---\n"
  );

  let commands: unknown[] | undefined;
  const faux = fauxProvider({ provider: "faux", models: [{ id: "nested-test" }] });
  const requests: string[] = [];
  faux.setResponses(
    [
      fauxAssistantMessage([fauxToolCall("read", { path: "pkg/deep/file.ts" }, { id: "a" })]),
      fauxAssistantMessage("done")
    ].map((step) => (context) => {
      requests.push(JSON.stringify(context.messages));

      return step;
    })
  );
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
  expect(requests[1]).toContain("AUTO PARENT RULES");
  expect(requests[1]).not.toContain("NESTED DEPLOY SKILL");
});
