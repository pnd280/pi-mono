import { mkdir, writeFile } from "node:fs/promises";
import { rm } from "node:fs/promises";
import path from "node:path";

import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type ExtensionAPI
} from "@earendil-works/pi-coding-agent";
import { createValidationWorkspace, isolateEnvironment } from "@pi-mono/libs/validation/pi-process";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import nestedInstructions from "../index.ts";
import { listingType } from "./skill-listings.ts";

it("registers and lists no nested skill in an untrusted project", async () => {
  const root = await createValidationWorkspace("pi-nested-instructions-");
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  onTestFinished(() => void vi.unstubAllEnvs());
  const cwd = path.join(root, "work");
  const agentDir = path.join(root, "agent");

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
  isolateEnvironment(root);

  const settingsManager = SettingsManager.inMemory({
    compaction: { enabled: false },
    retry: { enabled: false }
  });
  settingsManager.setProjectTrusted(false);
  let commands: unknown[] | undefined;
  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noThemes: true,
    noPromptTemplates: true,
    extensionFactories: [
      (pi: ExtensionAPI) => {
        pi.on("input", () => {
          commands = pi.getCommands().filter((command) => command.source === "skill");
        });
      },
      nestedInstructions
    ]
  });
  await resourceLoader.reload();
  expect(resourceLoader.getExtensions().errors).toEqual([]);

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
  const modelRuntime = await ModelRuntime.create({
    authPath: path.join(agentDir, "auth.json"),
    modelsPath: null,
    modelsStorePath: path.join(agentDir, "models.json"),
    refreshOnCreate: false,
    allowModelNetwork: false
  });
  modelRuntime.registerNativeProvider(faux.provider);
  const sessionManager = SessionManager.inMemory(cwd);
  const { session } = await createAgentSession({
    cwd,
    agentDir,
    settingsManager,
    resourceLoader,
    modelRuntime,
    model: faux.models[0],
    thinkingLevel: "off",
    sessionManager,
    tools: ["read"]
  });
  onTestFinished(() => session.dispose());
  const errors: unknown[] = [];
  await session.bindExtensions({ mode: "print", onError: (error) => void errors.push(error) });

  await session.prompt("Read a nested file");
  expect(errors).toEqual([]);
  expect(commands).toEqual([]);
  expect(
    sessionManager
      .getBranch()
      .filter((entry) => entry.type === "custom_message" && entry.customType === listingType)
  ).toEqual([]);
  expect(requests[1]).toContain("AUTO PARENT RULES");
  expect(requests[1]).not.toContain("NESTED DEPLOY SKILL");
});
