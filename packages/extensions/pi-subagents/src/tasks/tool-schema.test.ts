import { describe, expect, test } from "vite-plus/test";

import { checkLaunchArgs, checkTemplateArgs, resolveLaunchPaths } from "./tool-schema.ts";

const resolved = (args: string[]) => resolveLaunchPaths(args, (path) => `/template/${path}`);

describe("resolveLaunchPaths", () => {
  test("resolves path flags that follow a removed --agent-dir pair", () => {
    expect(resolved(["--name", "--agent-dir", "profile", "--tools", "-e", "origin.ts"])).toEqual([
      "--name",
      "--agent-dir",
      "/template/profile",
      "--tools",
      "-e",
      "/template/origin.ts"
    ]);
  });

  test("takes the token after --agent-dir as its value, even a flag", () => {
    expect(resolved(["--agent-dir", "--agent-dir", "foo"])).toEqual([
      "--agent-dir",
      "/template/--agent-dir",
      "foo"
    ]);
  });
});

describe("checkLaunchArgs", () => {
  test.each([
    [["--name", "--agent-dir", "x"], "launch_args cannot end with --name: give it a value"],
    [["--mode", "json"], "launch_args cannot contain --mode: a child always runs in RPC mode"],
    [["--agent-dir", ""], "launch_args cannot contain --agent-dir without a directory"],
    [["--name", "n", "--agent-dir"], "launch_args cannot contain --agent-dir without a directory"]
  ])("rejects %j", (args, message) => {
    expect(() => checkLaunchArgs(args)).toThrow(message);
  });
});

describe("checkTemplateArgs", () => {
  test.each([
    [
      ["--name", "--agent-dir", "call-profile", "child"],
      ["--agent-dir", "template-profile"],
      "--agent-dir"
    ],
    [
      ["--agent-dir", "call-profile"],
      ["--name", "--agent-dir", "template-profile", "child"],
      "--agent-dir"
    ],
    [["--name", "--agent-dir", "x", "--models", "--tools", "read"], ["--tools", "grep"], "--tools"],
    [["--tools", "read"], ["--name", "--agent-dir", "x", "--models", "--tools", "grep"], "--tools"]
  ])("rejects %j with template %j", (call, template, flag) => {
    expect(() => checkTemplateArgs(call, template, "t")).toThrow(
      `launch_args cannot contain ${flag}: template t sets it`
    );
  });
});
