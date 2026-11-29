import { describe, expect, test } from "vite-plus/test";

import { checkLaunchArgs, checkTemplateArgs, resolveLaunchPaths } from "./tool-schema.ts";

// Pi takes each `--agent-dir` and the token after it out of its arguments before it parses the others.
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

  test("keeps the order of the arguments and Pi's file URLs", () => {
    expect(
      resolved(["-e", "a.ts", "--agent-dir", "file:///agent", "--skill", "s", "--agent-dir", "b"])
    ).toEqual([
      "-e",
      "/template/a.ts",
      "--agent-dir",
      "file:///agent",
      "--skill",
      "/template/s",
      "--agent-dir",
      "/template/b"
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
    [["--agent-dir", ""], "launch_args cannot contain --agent-dir without a directory"],
    [["--name", "n", "--agent-dir"], "launch_args cannot contain --agent-dir without a directory"]
  ])("rejects %j", (args, message) => {
    expect(() => checkLaunchArgs(args)).toThrow(message);
  });

  test.each([[["--agent-dir", "--name"]], [["--agent-dir", "--agent-dir", "foo"]]])(
    "accepts %j",
    (args) => {
      expect(() => checkLaunchArgs(args)).not.toThrow();
    }
  );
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

  test.each([
    [["--agent-dir=x"], ["--agent-dir", "t"]],
    [["--agent-dir", "x"], ["--agent-dir=t"]]
  ])("accepts %j with template %j", (call, template) => {
    expect(() => checkTemplateArgs(call, template, "t")).not.toThrow();
  });
});
