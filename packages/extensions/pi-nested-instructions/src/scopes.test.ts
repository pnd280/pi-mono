import { symlink } from "node:fs/promises";
import path from "node:path";

import type { JsonObject } from "@earendil-works/pi-ai";
import { afterEach, beforeEach, expect, it } from "vite-plus/test";

import { inferScope } from "./scopes.ts";
import { fixture } from "./test-fixture.ts";

let fs: Awaited<ReturnType<typeof fixture>>;
beforeEach(async () => {
  fs = await fixture();
});
afterEach(async () => {
  await fs.dispose();
});

const scopes = (name: string, input: JsonObject) =>
  inferScope({ toolCallId: "scope", toolName: name, input }, fs.cwd);
const inCwd = (...names: string[]) => names.map((name) => path.join(fs.cwd, name));

it("keeps scopes strictly inside cwd", async () => {
  await fs.write("pkg/deep/file.ts");
  expect(await scopes("read", { path: "pkg/deep/file.ts" })).toEqual({
    directories: inCwd("pkg/deep", "pkg"),
    reads: []
  });
  expect(await scopes("read", { path: "AGENTS.md" })).toEqual({ directories: [], reads: [] });
  expect(await scopes("read", { path: "../outside/AGENTS.md" })).toEqual({
    directories: [],
    reads: []
  });
});

it("does not traverse symlink destinations' ancestor chains", async () => {
  await fs.write("../outside/deep/file.ts");
  await symlink(path.join(fs.root, "outside/deep"), path.join(fs.cwd, "alias"));
  expect(await scopes("read", { path: "alias/file.ts" })).toEqual({
    directories: inCwd("alias"),
    reads: []
  });
});
