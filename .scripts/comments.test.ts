import { parseSync } from "vite-plus";
import { expect, it } from "vite-plus/test";

import { deletableComments } from "./comments.ts";

it("reports only parser comments", () => {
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
    parseSync("fixture.tsx", source).comments.map(({ start, end }) => source.slice(start, end))
  ).toEqual([
    "// first line of a run",
    "//   second line of the run",
    "// after a blank line",
    "/** documentation */",
    "// trailing",
    "/* expression */"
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
  const text = `${comment}\nrun();\n`;

  expect(deletableComments(parseSync("fixture.ts", text).comments)).toHaveLength(
    directive === undefined ? 1 : 0
  );
});
