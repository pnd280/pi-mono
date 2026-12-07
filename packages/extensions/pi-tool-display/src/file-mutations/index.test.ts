import * as fs from "node:fs/promises";
import { join } from "node:path";

import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { afterEach, expect, it, vi } from "vite-plus/test";

import type { PatchLimits } from "../bounded-diff/index.ts";
import type { FileMutation } from "./index.ts";
import { observedMutationTool as fixture } from "./test-fixture.ts";

vi.mock("node:fs/promises", { spy: true });

afterEach(() => {
  vi.resetAllMocks();
});

const limits: PatchLimits = {
  maxSourceBytes: 1024 * 1024,
  maxPatchBytes: 128 * 1024,
  maxEditLength: 2000,
  timeoutMs: STEP_TIMEOUT_MS,
  contextLines: 4
};

const recorders = (observations: FileMutation[], maxSourceBytes: number) => () =>
  [0, 1].map(() => ({
    maxSourceBytes,
    completed: (change: FileMutation) => {
      observations.push(change);
    }
  }));

it("shares edit I/O and the native patch across consumers, with no observation read", async () => {
  const observations: FileMutation[] = [];
  const { directory, run } = await fixture("edit", recorders(observations, limits.maxSourceBytes));
  const path = join(directory, "file");
  const before = "unchanged\n".repeat(10000) + "before\n";
  await fs.writeFile(path, before);
  const read = vi.mocked(fs.readFile).mockClear();
  const open = vi.mocked(fs.open).mockClear();
  const writes = vi.mocked(fs.writeFile).mockClear();
  const result = await run("edit", { path, edits: [{ oldText: "before", newText: "after" }] });
  expect(read).toHaveBeenCalledTimes(1);
  expect(open).not.toHaveBeenCalled();
  expect(writes).toHaveBeenCalledTimes(1);
  expect(observations.map((change) => change.before)).toEqual([
    { status: "ready", text: before },
    { status: "ready", text: before }
  ]);
  const pending = observations[0]!.patch(limits);
  expect(observations[1]!.patch(limits)).toBe(pending);
  const patch = await pending;
  const nativePatch: unknown = Reflect.get(result.details ?? {}, "patch");
  expect(patch).toEqual({ status: "ready", patch: nativePatch });
  expect(
    await observations[0]!.patch({ ...limits, maxSourceBytes: 0, maxEditLength: 0, timeoutMs: 0 })
  ).toEqual(patch);
  expect(await observations[0]!.patch({ ...limits, maxPatchBytes: 0 })).toEqual({
    status: "patch-too-large"
  });
});

it("shares one pre-write read and preserves alias mutation order", async () => {
  const observations: FileMutation[] = [];
  const { directory, run } = await fixture("write", recorders(observations, 1024));
  await fs.mkdir(join(directory, "real"));
  await fs.symlink(join(directory, "real"), join(directory, "alias"));
  const open = vi.mocked(fs.open).mockClear();
  const read = vi.mocked(fs.readFile).mockClear();
  await run("create", { path: "alias/nested/file", content: "first\n" });
  expect(open).toHaveBeenCalledTimes(1);
  expect(read).not.toHaveBeenCalled();
  expect(observations[0]?.before.status).toBe("missing");
  expect(observations[0]?.path).toBe(join(await fs.realpath(directory), "real/nested/file"));
  await Promise.all([
    run("one", { path: "alias/nested/file", content: "second\n" }),
    run("two", { path: "real/nested/file", content: "last\n" })
  ]);
  const unique = [...new Set(observations)].sort((a, b) => a.sequence - b.sequence);
  expect(unique.map((value) => value.before)).toEqual([
    { status: "missing" },
    { status: "ready", text: "first\n" },
    { status: "ready", text: "second\n" }
  ]);
});

it("isolates observer errors and reports committed writes even if cancellation hides the result", async () => {
  const abort = new AbortController();
  const changes: FileMutation[] = [];
  const { directory, run } = await fixture("write", () => [
    {
      maxSourceBytes: 100,
      started: () => {
        throw new Error("observer");
      },
      completed: () => {
        throw new Error("observer");
      }
    },
    {
      maxSourceBytes: 100,
      started: () => abort.abort(),
      completed: (change) => {
        changes.push(change);
      }
    }
  ]);
  await expect(run("write", { path: "file", content: "written" }, abort.signal)).rejects.toThrow(
    "aborted"
  );
  expect(await fs.readFile(join(directory, "file"), "utf8")).toBe("written");
  expect(changes[0]?.outcome).toBe("success");
  expect(changes[0]?.after).toEqual({ status: "ready", text: "written" });

  const capture = new AbortController();
  vi.mocked(fs.open).mockImplementationOnce(async (path, flags) => {
    capture.abort();

    return fs.open(path, flags);
  });
  await expect(run("capture", { path: "file", content: "never" }, capture.signal)).rejects.toThrow(
    "aborted"
  );
  expect(await fs.readFile(join(directory, "file"), "utf8")).toBe("written");
});

it("does not report a mutation when an edit fails before attempting a disk write", async () => {
  const started = vi.fn();
  const completed = vi.fn<(mutation: FileMutation) => void>();
  const { directory, run } = await fixture("edit", () => [
    { maxSourceBytes: 1024, started, completed }
  ]);
  const path = join(directory, "file");
  await fs.writeFile(path, "unchanged\n");
  const write = vi.mocked(fs.writeFile).mockClear();
  await expect(
    run("edit", { path, edits: [{ oldText: "absent text", newText: "proposed" }] })
  ).rejects.toThrow();
  expect(write).not.toHaveBeenCalled();
  expect(started).not.toHaveBeenCalled();
  expect(completed).not.toHaveBeenCalled();
  expect(await fs.readFile(path, "utf8")).toBe("unchanged\n");
});

it("memoizes shared generated patches, isolates rejected completions, and releases the native queue while awaiting them", async () => {
  const requested = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const patches: ReturnType<FileMutation["patch"]>[] = [];
  const changes: FileMutation[] = [];
  const { run } = await fixture("write", (id) =>
    [0, 1].map((index) => ({
      maxSourceBytes: 1024,
      async completed(mutation) {
        changes.push(mutation);
        if (id !== "first") return;
        const patch = mutation.patch(limits);
        patches.push(patch);
        if (index === 1) requested.resolve();
        await patch;

        if (index === 0) {
          await release.promise;
          throw new Error("Async observer failure");
        }
      }
    }))
  );
  let finished = false;
  const first = run("first", { path: "file", content: "first\n" }).then((result) => {
    finished = true;

    return result;
  });

  const step = <T>(wait: Promise<T>, name: string) =>
    Promise.race([
      wait,
      new Promise<never>((_resolve, reject) =>
        AbortSignal.timeout(STEP_TIMEOUT_MS).addEventListener("abort", () =>
          reject(new Error(`${name} did not finish`))
        )
      )
    ]);

  try {
    await step(requested.promise, "first completion");
    expect(patches[0]).toBe(patches[1]);
    expect((await patches[0])?.status).toBe("ready");
    await step(run("second", { path: "file", content: "second\n" }), "second write");
    expect(finished).toBe(false);
    expect(changes[2]?.before).toEqual({ status: "ready", text: "first\n" });
    expect(changes[2]?.sequence).toBeGreaterThan(changes[0]!.sequence);
  } finally {
    release.resolve();
    await first;
  }
});
