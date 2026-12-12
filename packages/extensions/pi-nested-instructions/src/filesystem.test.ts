import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { JsonObject } from "@earendil-works/pi-ai";
import { expect, it, onTestFinished } from "vite-plus/test";

import { discover } from "./discovery.ts";
import { decodeNotice } from "./messages.ts";
import { inferScope } from "./scopes.ts";
import { findSkillFolders } from "./skill-folders.ts";

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), "pi-nested-instructions-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const cwd = path.join(root, "work");

  return {
    root,
    cwd,
    async write(name: string, content = name) {
      const file = path.resolve(cwd, name);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, content);

      return file;
    }
  };
}

const scopes = (cwd: string, input: JsonObject) =>
  inferScope({ toolCallId: "scope", toolName: "read", input }, cwd);

it("keeps scopes strictly inside the lexical cwd, without symlink-target ancestors", async () => {
  const fs = await fixture();
  const inCwd = (...names: string[]) => names.map((name) => path.join(fs.cwd, name));
  await fs.write("pkg/deep/file.ts");
  await fs.write("../outside/deep/file.ts");
  await symlink(path.join(fs.root, "outside/deep"), path.join(fs.cwd, "alias"));

  expect(await scopes(fs.cwd, { path: "pkg/deep/file.ts" })).toEqual({
    directories: inCwd("pkg/deep", "pkg"),
    reads: []
  });
  expect(await scopes(fs.cwd, { path: "AGENTS.md" })).toEqual({ directories: [], reads: [] });
  expect(await scopes(fs.cwd, { path: "../outside/AGENTS.md" })).toEqual({
    directories: [],
    reads: []
  });
  expect(await scopes(fs.cwd, { path: "alias/file.ts" })).toEqual({
    directories: inCwd("alias"),
    reads: []
  });
});

it("loads a symlinked instruction file at its lexical path, without its destination's ancestors", async () => {
  const fs = await fixture();
  await fs.write("../external/AGENTS.md", "do not load this");
  const linked = await fs.write("../external/rules.txt", "linked rules");
  await mkdir(path.join(fs.cwd, "pkg"), { recursive: true });
  await symlink(linked, path.join(fs.cwd, "pkg/AGENTS.md"));
  const call = { toolCallId: "call", toolName: "read", input: { path: "pkg/deep/file.ts" } };
  const notices = (await discover([call], fs.cwd, [], new Map())).flatMap((entry) =>
    entry.type === "custom_message"
      ? [{ path: decodeNotice(entry).notice?.path, content: entry.content }]
      : []
  );

  expect(notices.map((notice) => notice.path)).toEqual([path.join(fs.cwd, "pkg/AGENTS.md")]);
  expect(notices[0]?.content).toContain(
    '<project_instructions path="pkg/AGENTS.md">\nlinked rules\n</project_instructions>'
  );
});

it("never enters a symlinked directory and finds no skill folder through a link that leaves cwd", async () => {
  const fs = await fixture();
  const skill = "---\nname: linked\ndescription: linked skill\n---\n";
  await fs.write("pkg/.agents/skills/local/SKILL.md", skill);
  await fs.write("../external/.agents/skills/outside/SKILL.md", skill);
  await fs.write(".hidden/inner/.agents/skills/inside/SKILL.md", skill);
  await symlink(path.join(fs.cwd, ".hidden/inner"), path.join(fs.cwd, "inner"));
  await mkdir(path.join(fs.cwd, "escape/.agents"), { recursive: true });
  await symlink(
    path.join(fs.root, "external/.agents/skills"),
    path.join(fs.cwd, "escape/.agents/skills")
  );

  expect([...(await findSkillFolders(fs.cwd))]).toEqual([
    [path.join(fs.cwd, "pkg"), [path.join(fs.cwd, "pkg/.agents/skills")]]
  ]);
});
