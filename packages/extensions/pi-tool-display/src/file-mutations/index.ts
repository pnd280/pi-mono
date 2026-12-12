import { constants } from "node:fs";
import { access, mkdir, readFile, readlink, realpath, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

import {
  createEditToolDefinition,
  createWriteToolDefinition,
  type ToolDefinition
} from "@earendil-works/pi-coding-agent";
import { z } from "zod";

import { OBSERVATION_BYTES } from "../diff.ts";
import { decodeTextFile, observeTextFile, type FileObservation } from "./source.ts";

export type FileMutation = {
  readonly path: string;
  readonly before: FileObservation;
  readonly after: FileObservation;
  readonly outcome: "success" | "failure";
  readonly nativePatch?: string | undefined;
};

export type MutationSink = {
  started?(): void;
  completed(mutation: FileMutation): void | Promise<void>;
};

const patchSchema = z.object({ patch: z.string() });
const MAX_LINK_HOPS = 40;

function safely<T>(action: () => T): T | undefined {
  try {
    return action();
  } catch {
    return undefined;
  }
}

async function canonicalPath(path: string, hops = 0): Promise<string> {
  try {
    return await realpath(path);
  } catch {
    const parent = dirname(path);
    if (parent === path) return path;
    const directory = await canonicalPath(parent, hops);
    const target = hops < MAX_LINK_HOPS ? await readlink(path).catch(() => undefined) : undefined;

    return target === undefined
      ? join(directory, basename(path))
      : canonicalPath(resolve(directory, target), hops + 1);
  }
}

export function observeMutationDefinition(
  original: ToolDefinition,
  cwd: string,
  begin: (id: string) => MutationSink | undefined
): ToolDefinition {
  return {
    ...original,
    async execute(id, args, signal, onUpdate, context) {
      const sink = safely(() => begin(id));
      if (!sink) return original.execute(id, args, signal, onUpdate, context);
      let before: FileObservation = { status: "unavailable" };
      let mutation: FileMutation | undefined;
      let nativePatch: string | undefined;

      const performWrite = async (path: string, content: string) => {
        if (original.name === "write") before = await observeTextFile(path, OBSERVATION_BYTES);
        const identity = await canonicalPath(path);
        if (signal?.aborted) throw new Error("Operation aborted");
        mutation = {
          path: identity,
          before,
          after:
            Buffer.byteLength(content) <= OBSERVATION_BYTES
              ? { status: "ready", text: content.toWellFormed() }
              : { status: "too-large" },
          outcome: "failure"
        };
        safely(() => sink.started?.());
        await writeFile(path, content, "utf8");
        mutation = { ...mutation, outcome: "success" };
      };

      const definition: Pick<ToolDefinition, "execute"> =
        original.name === "edit"
          ? createEditToolDefinition(cwd, {
              operations: {
                access: (path) => access(path, constants.R_OK | constants.W_OK),
                async readFile(path) {
                  const bytes = await readFile(path);
                  before = decodeTextFile(bytes, OBSERVATION_BYTES);

                  return bytes;
                },
                writeFile: performWrite
              }
            })
          : createWriteToolDefinition(cwd, {
              operations: {
                mkdir: async (path) => {
                  await mkdir(path, { recursive: true });
                },
                writeFile: performWrite
              }
            });

      try {
        const result = await definition.execute(id, args, signal, onUpdate, context);
        const candidate = patchSchema.safeParse(result.details).data?.patch;
        if (candidate?.isWellFormed()) nativePatch = candidate;

        return result;
      } finally {
        if (mutation)
          try {
            await sink.completed({ ...mutation, nativePatch });
          } catch {}
      }
    }
  };
}
