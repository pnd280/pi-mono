import { describe, expect, test } from "vite-plus/test";

import { checkLaunchArgs, resolveLaunchPaths } from "./tool-schema.ts";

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
