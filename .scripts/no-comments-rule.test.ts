import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { RuleTester } from "vite-plus/lint/plugins-dev";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { updatedBaseline } from "./comment-baseline.ts";
import { noCommentsRule } from "./no-comments-rule.ts";

RuleTester.describe = describe;
RuleTester.it = it;

const cwd = mkdtempSync(join(tmpdir(), "no-comments-rule-"));

mkdirSync(join(cwd, ".scripts"));
mkdirSync(join(cwd, "packages/package"), { recursive: true });
writeFileSync(join(cwd, ".scripts/comment-baseline.json"), JSON.stringify({ "src/allowed.ts": 2 }));

afterAll(() => {
  rmSync(cwd, { recursive: true, force: true });
});

new RuleTester({ cwd: join(cwd, "packages/package") }).run("no-comments", noCommentsRule(cwd), {
  valid: [
    { filename: join(cwd, "src/allowed.ts"), code: "// one\nconst a = 1; /* two */\n" },
    {
      filename: join(cwd, "src/clean.ts"),
      code: "// oxlint-disable-next-line no-console\nconsole.log(1); // @ts-expect-error reason\n"
    }
  ],
  invalid: [
    {
      filename: join(cwd, "src/allowed.ts"),
      code: "// one\n// two\nconst a = 1; // three\n",
      errors: [
        {
          line: 1,
          message:
            "src/allowed.ts has 3 non-directive comments; .scripts/comment-baseline.json allows 2. Delete the comment and let names and structure carry the meaning. Record a decision in an ADR. Fix a hack instead of excusing it."
        }
      ]
    },
    {
      filename: join(cwd, "src/allowed.ts"),
      code: "const a = 1;\n// one\n",
      errors: [
        {
          line: 1,
          message:
            ".scripts/comment-baseline.json is out of date: src/allowed.ts has 1 non-directive comments but the baseline allows 2. Run `node .scripts/comment-baseline.ts` to lower it."
        }
      ]
    },
    {
      filename: join(cwd, "src/clean.ts"),
      code: "const a = 1;\n\n/** why */\nexport { a };\n",
      errors: [{ line: 3, message: /^src\/clean\.ts has 1 non-directive comments; .* allows 0\./ }]
    }
  ]
});

describe("updatedBaseline", () => {
  it("lowers allowances and drops files that reached zero or are gone", () => {
    expect(
      updatedBaseline(
        { "b.ts": 3, "a.ts": 2, "clean.ts": 1, "gone.ts": 4 },
        new Map([
          ["b.ts", 1],
          ["a.ts", 2],
          ["clean.ts", 0]
        ])
      )
    ).toEqual({ baseline: { "a.ts": 2, "b.ts": 1 }, problems: [] });
  });

  it("refuses to raise an allowance or add a file", () => {
    expect(
      updatedBaseline(
        { "a.ts": 1 },
        new Map([
          ["a.ts", 2],
          ["new.ts", 1]
        ])
      ).problems
    ).toEqual([
      "a.ts has 2 non-directive comments but .scripts/comment-baseline.json allows 1. Delete the new comments; the baseline only shrinks.",
      "new.ts has 1 non-directive comments but .scripts/comment-baseline.json allows 0. Delete the new comments; the baseline only shrinks."
    ]);
  });
});
