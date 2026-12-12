import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createEditToolDefinition,
  createWriteToolDefinition,
  defineTool
} from "@earendil-works/pi-coding-agent";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { createToolContext } from "@pi-mono/libs/validation/tool-context";
import { afterEach, expect, it, onTestFinished, vi } from "vite-plus/test";

import { useStepPatchDeadline } from "../../validation/bounded-diff/index.ts";
import { createBoundedPatch } from "../bounded-diff/index.ts";
import type { DisplayFact } from "../contracts.ts";
import { parseRetainedPatch } from "../diff.ts";
import { displayMutationSink } from "../observation/native.ts";
import { record } from "../values.ts";
import { observeMutationDefinition, type FileMutation, type MutationSink } from "./index.ts";
import { observeTextFile } from "./source.ts";

vi.mock("node:fs/promises", { spy: true });

afterEach(() => {
  vi.resetAllMocks();
});

async function temporaryDirectory(): Promise<string> {
  const directory = await fs.mkdtemp(join(tmpdir(), "tool-display-mutations-"));
  onTestFinished(() => fs.rm(directory, { recursive: true, force: true }));

  return directory;
}

async function fixture(kind: "edit" | "write", begin: (id: string) => MutationSink | undefined) {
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

it("attributes concurrent aliased edits from each call's native patch without rereading the target", async () => {
  useStepPatchDeadline();
  const changes = new Map<string, DisplayFact>();
  const { directory, run } = await fixture("edit", (id) =>
    displayMutationSink(
      {
        started() {},
        preview() {},
        fact: (fact) => {
          if (fact.kind === "change") changes.set(id, fact);
        }
      },
      "edit"
    )
  );
  const path = join(directory, "file");
  await fs.writeFile(path, "before\nbeta\n");
  const alias = process.platform === "win32" ? join("linked", "file") : "alias";
  if (process.platform === "win32")
    await fs.symlink(directory, join(directory, "linked"), "junction");
  else await fs.symlink("file", join(directory, "alias"));
  const open = vi.mocked(fs.open).mockClear();
  const results = await Promise.all([
    run("first", { path: "file", edits: [{ oldText: "before", newText: "after" }] }),
    run("second", { path: alias, edits: [{ oldText: "beta", newText: "BETA" }] })
  ]);
  expect(open).not.toHaveBeenCalled();
  expect(await fs.readFile(path, "utf8")).toBe("after\nBETA\n");

  const patch = (id: string) => {
    const change = changes.get(id);

    return change?.kind === "change" ? change.patch : undefined;
  };

  const changed = (id: string) =>
    parseRetainedPatch(patch(id) ?? "")?.hunks[0]?.lines.filter((line) => line.kind !== "context");
  expect(changed("first")).toEqual([
    { kind: "removed", text: "before", oldLine: 1 },
    { kind: "added", text: "after", newLine: 1 }
  ]);
  expect(changed("second")).toEqual([
    { kind: "removed", text: "beta", oldLine: 2 },
    { kind: "added", text: "BETA", newLine: 2 }
  ]);
  for (const [index, id] of ["first", "second"].entries())
    expect(patch(id)).toBe(record(results[index]!.details).patch);
});

it("writes nothing when aborted before commit and reports a committed write despite a later abort", async () => {
  const changes: FileMutation[] = [];
  const late = new AbortController();
  const { directory, run } = await fixture("write", (id) => ({
    started: () => {
      if (id === "late") late.abort();
    },
    completed: (change) => {
      changes.push(change);
    }
  }));
  const path = join(directory, "file");
  const early = new AbortController();
  vi.mocked(fs.open).mockImplementationOnce(async (target, flags) => {
    early.abort();

    return fs.open(target, flags);
  });
  await expect(run("early", { path: "file", content: "never" }, early.signal)).rejects.toThrow(
    "aborted"
  );
  await expect(fs.access(path)).rejects.toThrow("ENOENT");

  await expect(run("late", { path: "file", content: "written" }, late.signal)).rejects.toThrow(
    "aborted"
  );
  expect(await fs.readFile(path, "utf8")).toBe("written");
  expect(changes.at(-1)).toMatchObject({
    outcome: "success",
    after: { status: "ready", text: "written" }
  });
});

it("returns source only when it is complete UTF-8 that did not change during capture", async () => {
  const directory = await temporaryDirectory();
  const path = join(directory, "source");
  const text = "\uFEFFexact\r\n界😀\uFFFD";
  await fs.writeFile(path, text);
  expect(await observeTextFile(path, Buffer.byteLength(text))).toEqual({ status: "ready", text });
  expect(await observeTextFile(path, Buffer.byteLength(text) - 1)).toEqual({ status: "too-large" });

  vi.mocked(fs.open).mockImplementationOnce(async (target, flags) => {
    const handle = await fs.open(target, flags);
    const stat = handle.stat.bind(handle);
    Object.assign(handle, {
      stat: async () => {
        const stats = await stat();
        await fs.appendFile(path, "x");

        return stats;
      }
    });

    return handle;
  });
  expect(await observeTextFile(path, 1024)).toEqual({ status: "changed" });

  await fs.writeFile(path, Buffer.from([0xff]));
  expect(await observeTextFile(path, 1)).toEqual({ status: "invalid-utf8" });
});

it("rejects oversized sources before diffing and oversized generated patches", async () => {
  const change = (after: string, limits: { maxSourceBytes: number; maxPatchBytes: number }) =>
    createBoundedPatch({
      ...limits,
      maxEditLength: 2000,
      timeoutMs: STEP_TIMEOUT_MS,
      contextLines: 4,
      path: "file.txt",
      before: "",
      after
    });
  expect(await change("éé", { maxSourceBytes: 3, maxPatchBytes: 1024 })).toEqual({
    status: "source-too-large"
  });
  expect(await change("界".repeat(50), { maxSourceBytes: 1024, maxPatchBytes: 200 })).toEqual({
    status: "patch-too-large"
  });
});
