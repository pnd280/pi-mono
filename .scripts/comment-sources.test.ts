import { expect, it } from "vite-plus/test";

import { sourceCommentBlocks } from "./comment-sources.ts";

it("reports only parser comments, grouping adjacent own-line line comments into one block", () => {
  const source = [
    "#!/usr/bin/env node",
    'const url = "https://example.com/* not a comment */";',
    "const template = `// not ${`/* nested */`} a comment`;",
    "const pattern = /\\/\\/ not a comment/g;",
    "// first line of a run",
    "//   second line of the run",
    "",
    "// after a blank line",
    "/** documentation */",
    "const value = 1; // trailing",
    'export const view = <a href="//host">// JSX text {/* expression */}</a>;'
  ].join("\n");

  expect(
    sourceCommentBlocks("fixture.tsx", source).map(({ comments, kind, ownLine, start, end }) => ({
      text: source.slice(start, end),
      commentCount: comments.length,
      kind,
      ownLine
    }))
  ).toEqual([
    {
      text: "// first line of a run\n//   second line of the run",
      commentCount: 2,
      kind: "line",
      ownLine: true
    },
    { text: "// after a blank line", commentCount: 1, kind: "line", ownLine: true },
    { text: "/** documentation */", commentCount: 1, kind: "jsdoc", ownLine: true },
    { text: "// trailing", commentCount: 1, kind: "line", ownLine: false },
    { text: "/* expression */", commentCount: 1, kind: "block", ownLine: false }
  ]);
});

it.each([
  ["// oxlint-disable-next-line no-control-regex -- reason", "lint-suppression"],
  ["/* eslint-disable */", "lint-suppression"],
  ["// oxlint-enable", "lint-suppression"],
  ["// @ts-expect-error reason", "typescript-pragma"],
  ["// @ts-nocheck", "typescript-pragma"],
  ['/// <reference types="node" />', "triple-slash-directive"],
  ["/** @vitest-environment node */", "vitest-environment"],
  ["/* v8 ignore next */", "coverage-ignore"],
  ["/* istanbul ignore else */", "coverage-ignore"],
  ["/* #__PURE__ */", "bundler-annotation"],
  ["/* @vite-ignore */", "bundler-annotation"],
  ["/** @jsxImportSource preact */", "jsx-pragma"],
  ["/** Intro\n * @jsxImportSource preact\n */", "jsx-pragma"],
  ["/** @internal */", "typescript-pragma"],
  ["/*! Copyright notice */", "licence-banner"],
  ["/** Copyright notice\n * @license MIT\n */", "licence-banner"],
  ["// prettier-ignore", "formatter-ignore"],
  ["// oxfmt-ignore", "formatter-ignore"],
  ["// disable the oxlint-disable-next-line comment later", undefined],
  ["// explains why @ts-expect-error is needed", undefined],
  ["/* the #__PURE__ annotation marks calls */", undefined],
  ["// biome-ignore lint: this repo does not run Biome", undefined]
])("classifies %s as directive %s", (comment, directive) => {
  const [block] = sourceCommentBlocks("fixture.ts", `${comment}\nrun();\n`);

  expect(block?.directive).toBe(directive);
});

it("keeps a directive line out of an adjacent run of explanation lines", () => {
  const source = "// explanation\n// oxlint-disable-next-line no-console\nconsole.log(1);\n";

  expect(
    sourceCommentBlocks("fixture.ts", source).map(({ comments, directive }) => ({
      count: comments.length,
      directive
    }))
  ).toEqual([
    { count: 1, directive: undefined },
    { count: 1, directive: "lint-suppression" }
  ]);
});
