import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { fauxAssistantMessage, fauxToolCall, type JsonObject } from "@earendil-works/pi-ai";
import { SessionManager, type SessionBoundaryDraft } from "@earendil-works/pi-coding-agent";
import { createValidationWorkspace } from "@pi-mono/libs/validation/pi-process";

import type { Invocation } from "./scopes.ts";

export async function fixture() {
  let manager!: SessionManager;
  const root = await createValidationWorkspace("pi-nested-instructions-", async (directory) => {
    manager = SessionManager.inMemory(path.join(directory, "work"));
  });
  const cwd = path.join(root, "work");
  let sequence = 0;

  return {
    root,
    cwd,
    manager,
    async write(name: string, content = name) {
      const file = path.resolve(cwd, name);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, content);

      return file;
    },
    call(toolName: string, input: JsonObject): Invocation {
      const toolCallId = `call-${++sequence}`;
      const callEntryId = manager.appendMessage(
        fauxAssistantMessage([fauxToolCall(toolName, input, { id: toolCallId })])
      );

      return { toolCallId, callEntryId, toolName, input };
    },
    append(entries: SessionBoundaryDraft[]) {
      return entries.map((entry) => {
        if (entry.type === "custom") return manager.appendCustomEntry(entry.customType, entry.data);
        if (entry.type === "custom_message")
          return manager.appendCustomMessageEntry(
            entry.customType,
            entry.content,
            entry.display,
            entry.details
          );
        throw new Error("Unexpected fixture entry");
      });
    },
    dispose: () => rm(root, { recursive: true, force: true })
  };
}
