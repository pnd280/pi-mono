import { mkdirSync, renameSync } from "node:fs";
import { chmod, open, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it, vi } from "vite-plus/test";

import { useStepPatchDeadline } from "../../validation/bounded-diff/index.ts";
import type { DisplayFact } from "../contracts.ts";
import { OBSERVATION_BYTES, parseRetainedPatch } from "../diff.ts";
import { observedMutationTool } from "../file-mutations/test-fixture.ts";
import { record } from "../values.ts";
import { displayMutationSink } from "./native.ts";

vi.mock("node:fs/promises", { spy: true });

function patchOf(fact: DisplayFact | undefined): string | undefined {
  return fact?.kind === "change" ? fact.patch : undefined;
}

async function observeMutation(
  name: "edit" | "write",
  options: { started?: () => void; maxSourceBytes?: number } = {}
) {
  useStepPatchDeadline();
  const facts = new Map<string, DisplayFact[]>();
  const { directory, run } = await observedMutationTool(name, (id) => {
    const sink = displayMutationSink(
      {
        started: options.started ?? (() => {}),
        preview() {},
        fact: (fact) => facts.set(id, [...(facts.get(id) ?? []), fact])
      },
      name
    );

    return [{ ...sink, maxSourceBytes: options.maxSourceBytes ?? sink.maxSourceBytes }];
  });

  return {
    path: join(directory, "file"),
    directory,
    facts: (id: string) => facts.get(id),
    change: (id: string) => facts.get(id)?.find((fact) => fact.kind === "change"),
    run
  };
}

it.each([
  ["within", {}],
  ["over", { maxSourceBytes: 1 }]
])(
  "attributes concurrent aliased edits from the native patch when the source is %s budget",
  async (_budget, options) => {
    const edit = await observeMutation("edit", options);
    await writeFile(edit.path, "\uFEFFbefore\nbeta\n");
    const alias = process.platform === "win32" ? join("linked", "file") : "alias";
    if (process.platform === "win32")
      await symlink(edit.directory, join(edit.directory, "linked"), "junction");
    else await symlink("file", join(edit.directory, "alias"));
    const reads = vi.mocked(readFile).mockClear();
    const opens = vi.mocked(open).mockClear();
    const results = await Promise.all([
      edit.run("first", { path: "file", edits: [{ oldText: "before", newText: "after" }] }),
      edit.run("second", { path: alias, edits: [{ oldText: "beta", newText: "BETA" }] })
    ]);
    expect(reads).toHaveBeenCalledTimes(2);
    expect(opens).not.toHaveBeenCalled();
    expect(await readFile(edit.path, "utf8")).toBe("\uFEFFafter\nBETA\n");
    const changed = (id: string) =>
      parseRetainedPatch(patchOf(edit.change(id))!)?.hunks[0]?.lines.filter(
        (line) => line.kind !== "context"
      );
    expect(changed("first")).toEqual([
      { kind: "removed", text: "before", oldLine: 1 },
      { kind: "added", text: "after", newLine: 1 }
    ]);
    expect(changed("second")).toEqual([
      { kind: "removed", text: "beta", oldLine: 2 },
      { kind: "added", text: "BETA", newLine: 2 }
    ]);
    for (const [index, id] of ["first", "second"].entries())
      expect(patchOf(edit.change(id))).toBe(record(results[index]!.details).patch);
    reads.mockClear();
    await expect(
      edit.run(
        "cancelled",
        { path: "file", edits: [{ oldText: "after", newText: "never" }] },
        AbortSignal.abort()
      )
    ).rejects.toThrow("aborted");
    expect(edit.facts("cancelled")).toBeUndefined();
    expect(reads).not.toHaveBeenCalled();
    expect(await readFile(edit.path, "utf8")).toBe("\uFEFFafter\nBETA\n");
  }
);

it("retains a failed edit proposal and preserves the native filesystem error", async () => {
  const edit = await observeMutation("edit", {
    started() {
      renameSync(edit.path, edit.path + ".original");
      mkdirSync(edit.path);
    }
  });
  await writeFile(edit.path, "before\n");
  await expect(
    edit.run("failed", { path: edit.path, edits: [{ oldText: "before", newText: "after" }] })
  ).rejects.toMatchObject({ code: "EISDIR" });
  expect(edit.facts("failed")).toContainEqual(
    expect.objectContaining({ kind: "operation", outcome: "failure" })
  );
  expect(patchOf(edit.change("failed"))).toContain("+after");
  expect(await readFile(edit.path + ".original", "utf8")).toBe("before\n");
});

it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
  "retains proposed failed writes and distinguishes unreadability from absence",
  async () => {
    const write = await observeMutation("write");
    await writeFile(write.path, "before\n", { mode: 0o400 });
    await expect(write.run("failed", { path: write.path, content: "after\n" })).rejects.toThrow();
    expect(write.facts("failed")).toEqual([
      expect.objectContaining({ kind: "change", change: "modification" }),
      expect.objectContaining({ kind: "operation", outcome: "failure" })
    ]);
    expect(patchOf(write.change("failed"))).toContain("-before");
    expect(await readFile(write.path, "utf8")).toBe("before\n");
    await chmod(write.path, 0o200);
    await write.run("unreadable", { path: write.path, content: "written\n" });
    expect(write.facts("unreadable")?.[0]).toMatchObject({
      kind: "change",
      change: "modification",
      unavailable: "source-unavailable"
    });
    expect(write.facts("unreadable")?.at(-1)).toMatchObject({
      kind: "operation",
      outcome: "success"
    });
    await chmod(write.path, 0o600);
    expect(await readFile(write.path, "utf8")).toBe("written\n");
  }
);

it("classifies BOM-bearing, oversized, created, and overwritten write changes from the shared capture", async () => {
  const write = await observeMutation("write");
  await writeFile(write.path, "\uFEFFbefore\n");
  const reads = vi.mocked(readFile).mockClear();
  const opens = vi.mocked(open).mockClear();
  await write.run("bom", { path: "file", content: "\uFEFFafter\n" });
  expect(reads).not.toHaveBeenCalled();
  expect(opens).toHaveBeenCalledTimes(1);
  expect(await readFile(write.path, "utf8")).toBe("\uFEFFafter\n");
  expect(parseRetainedPatch(patchOf(write.change("bom"))!)?.hunks[0]?.lines).toEqual([
    { kind: "removed", text: "\uFEFFbefore", oldLine: 1 },
    { kind: "added", text: "\uFEFFafter", newLine: 1 }
  ]);
  await write.run("oversized", { path: "file", content: "x".repeat(OBSERVATION_BYTES + 1) });
  expect(write.change("oversized")).toMatchObject({
    change: "modification",
    unavailable: "source-unavailable"
  });
  expect((await readFile(write.path)).length).toBe(OBSERVATION_BYTES + 1);
  await write.run("created", { path: "new", content: "new\n" });
  expect(write.change("created")).toMatchObject({ change: "creation" });
  await write.run("overwrite", { path: "new", content: "other\n" });
  expect(write.change("overwrite")).toMatchObject({ change: "modification" });
  expect(patchOf(write.change("overwrite"))).toContain("-new");
});
