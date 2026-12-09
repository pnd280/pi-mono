import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

import { expect, it } from "vite-plus/test";

import { containsPath } from "./paths.ts";
import { quotePosixShellArgument } from "./shell.ts";

it("does not confuse sibling prefixes with descendants", () => {
  const root = resolve("/workspace");
  expect(containsPath(root, root + "-other")).toBe(false);
});

it("preserves empty arguments, Unicode, whitespace, quotes, and shell syntax literally", () => {
  const values = [
    "",
    "plain",
    "space\tand\nnewline",
    "界😀",
    "a'b'c",
    '"\\$HOME $(printf injected) `printf injected`; * [a] ~ #'
  ];
  const output = execFileSync(
    "bash",
    [
      "--noprofile",
      "--norc",
      "-c",
      `printf '%s\\0' ${values.map(quotePosixShellArgument).join(" ")}`
    ],
    { encoding: "utf8", env: { PATH: process.env.PATH } }
  );
  expect(output).toBe(values.map((value) => `${value}\0`).join(""));
});
