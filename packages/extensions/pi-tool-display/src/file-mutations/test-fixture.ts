import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createEditToolDefinition,
  createWriteToolDefinition,
  defineTool
} from "@earendil-works/pi-coding-agent";
import { createToolContext } from "@pi-mono/libs/validation/tool-context";
import { onTestFinished } from "vite-plus/test";

import { observeMutationDefinition, type MutationSink } from "./index.ts";

export async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "tool-display-mutations-"));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));

  return directory;
}

export async function observedMutationTool(
  kind: "edit" | "write",
  begin: (id: string) => readonly MutationSink[]
) {
  const directory = await temporaryDirectory();
  const context = await createToolContext(directory);
  const definition =
    kind === "edit"
      ? defineTool(createEditToolDefinition(directory))
      : defineTool(createWriteToolDefinition(directory));
  const tool = observeMutationDefinition(definition, directory, begin);

  return {
    directory,
    run: (id: string, args: object, signal?: AbortSignal) =>
      tool.execute(id, args, signal, undefined, context)
  };
}
