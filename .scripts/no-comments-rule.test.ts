import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { noCommentsRule } from "./no-comments-rule.ts";

RuleTester.describe = describe;
RuleTester.it = it;

const message =
  "Delete the comment and let names and structure carry the meaning. Record a decision in an ADR. Fix a hack instead of excusing it.";

new RuleTester().run("no-comments", noCommentsRule, {
  valid: ["// oxlint-disable-next-line no-console\nconsole.log(1); // @ts-expect-error reason\n"],
  invalid: [
    {
      code: "// one\nconst a = 1;\n\n/** why */\nexport { a };\n",
      errors: [
        { line: 1, message },
        { line: 4, message }
      ]
    }
  ]
});
