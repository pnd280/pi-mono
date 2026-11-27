// Offline model for the release check in build-release.ts, so that a Pi run with every release extension can finish without credentials or network access. Its reply is "ok" only when both worker threads start and answer in the installed tree. Node loads worker files itself, without Pi's loader and its host packages, and Pi's print mode never starts them otherwise.
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { z } from "zod";

import type * as collectionProcessing from "../packages/extensions/pi-prompt-manager/src/storage/processing.ts";
import type * as boundedDiff from "../packages/extensions/pi-tool-display/src/bounded-diff/index.ts";

// The loader checks only that each export is callable. The workspace signatures type the probe options; results stay unknown until readySchema decodes them.
function callableSchema<Callable extends (options: never) => Promise<unknown>>() {
  return z.custom<(options: Parameters<Callable>[0]) => Promise<unknown>>(
    (value) => typeof value === "function"
  );
}

const boundedDiffSchema = z.object({
  createBoundedPatch: callableSchema<typeof boundedDiff.createBoundedPatch>()
});
const collectionProcessingSchema = z.object({
  readCollectionAsync: callableSchema<typeof collectionProcessing.readCollectionAsync>()
});
const readySchema = z.object({ status: z.literal("ready") });

async function probe(name: string, run: () => Promise<unknown>): Promise<string | undefined> {
  try {
    const result = await run();

    return readySchema.safeParse(result).success ? undefined : `${name}: ${JSON.stringify(result)}`;
  } catch (error) {
    return `${name}: ${error instanceof Error ? error.message : String(error)}`;
  }
}

async function probeWorkers(tree: string): Promise<string> {
  const failures = await Promise.all([
    probe("bounded-diff worker", async () => {
      const { createBoundedPatch } = boundedDiffSchema.parse(
        await import(
          pathToFileURL(join(tree, "extensions/pi-tool-display/src/bounded-diff/index.ts")).href
        )
      );

      return createBoundedPatch({
        path: "probe.txt",
        before: "before\n",
        after: "after\n",
        maxSourceBytes: 1024,
        maxPatchBytes: 1024,
        maxEditLength: 16,
        contextLines: 3,
        timeoutMs: 5000
      });
    }),
    probe("pi-prompt-manager collection worker", async () => {
      const { readCollectionAsync } = collectionProcessingSchema.parse(
        await import(
          pathToFileURL(join(tree, "extensions/pi-prompt-manager/src/storage/processing.ts")).href
        )
      );
      // The empty document that readCollection returns for a missing file, padded past `workerThreshold` (1 MiB) in processing.ts, so that the worker reads it.
      const cwd = "/release-check";
      const document = JSON.stringify({ version: 1, cwd, entries: [] });

      return readCollectionAsync({
        collection: "history",
        cwd,
        raw: Buffer.from(document.padEnd(2 * 1024 * 1024))
      });
    })
  ]);
  const messages = failures.filter((failure) => failure !== undefined);

  return messages.length > 0 ? messages.join("\n") : "ok";
}

export default function releaseCheckProvider(pi: ExtensionAPI) {
  const faux = fauxProvider({ provider: "release-check", models: [{ id: "model" }] });
  // build-release.ts starts Pi in the installed copy of the release tree.
  const tree = process.cwd();
  faux.setResponses([async () => fauxAssistantMessage(await probeWorkers(tree))]);
  pi.registerProvider(faux.provider);
}
