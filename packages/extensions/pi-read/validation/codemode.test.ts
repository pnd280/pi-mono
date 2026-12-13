import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  type ToolResultMessage
} from "@earendil-works/pi-ai";
import { createCodemodeExtension } from "@earendil-works/pi-coding-agent";
import { createSdkSession, createSdkWorkspace } from "@pi-mono/libs/validation/sdk-session";
import { expect, it } from "vite-plus/test";

import selectiveRead from "../index.ts";

const text = (message: ToolResultMessage | undefined) =>
  message?.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");

it("returns the source without the selection preview to a codemode script", async () => {
  const workspace = await createSdkWorkspace("pi-read-codemode-");
  const path = join(workspace.cwd, "demo.ts");
  await writeFile(path, "alpha\nbeta gamma\ndelta\n");
  const selection = { startLine: 2, startColumn: 6, endLine: 2, endColumn: 11 };
  const faux = fauxProvider({ provider: "read", models: [{ id: "offline" }] });
  faux.setResponses([
    fauxAssistantMessage([
      fauxToolCall("read", { path, selection }, { id: "direct" }),
      fauxToolCall(
        "codemode",
        {
          code: `return await tools.read(${JSON.stringify({ path, selection })});`
        },
        { id: "script" }
      )
    ]),
    fauxAssistantMessage("done")
  ]);
  const { session } = await createSdkSession(workspace, {
    extensions: [selectiveRead, createCodemodeExtension()],
    provider: faux.provider,
    model: faux.getModel(),
    tools: ["read", "codemode"],
    mode: "json"
  });

  await session.prompt("Read the selection directly and from a script.");

  const results = session.messages.filter((message) => message.role === "toolResult");
  const direct = text(results.find((message) => message.toolCallId === "direct"));
  const script = text(results.find((message) => message.toolCallId === "script"));
  expect(direct).toContain("Selected source preview");
  expect(script).toMatch(/^Script completed/);
  expect(script).toContain("alpha\nbeta gamma\ndelta");
  expect(script).not.toContain("Selected source preview");
});
