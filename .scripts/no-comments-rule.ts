import { readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { defineRule } from "vite-plus/lint/plugins";
import { z } from "zod";

import { deletableComments } from "./comments.ts";

export const baselineFile = ".scripts/comment-baseline.json";

export const baselineUpdateCommand = "node .scripts/comment-baseline.ts";

export const baselineSchema = z.record(z.string(), z.number().int().positive());

export function noCommentsRule(root: string) {
  let baseline: Record<string, number> | undefined;

  return defineRule({
    create: (context) => ({
      Program() {
        baseline ??= baselineSchema.parse(
          JSON.parse(readFileSync(join(root, baselineFile), "utf8"))
        );
        const file = relative(root, context.physicalFilename).split(sep).join("/");
        const allowance = baseline[file] ?? 0;
        const comments = deletableComments(context.sourceCode.getAllComments());
        const [first] = comments;

        if (first && comments.length > allowance)
          context.report({
            loc: first.loc,
            message: `${file} has ${comments.length} non-directive comments; ${baselineFile} allows ${allowance}. Delete the comment and let names and structure carry the meaning. Record a decision in an ADR. Fix a hack instead of excusing it.`
          });
        else if (comments.length < allowance)
          context.report({
            loc: { line: 1, column: 0 },
            message: `${baselineFile} is out of date: ${file} has ${comments.length} non-directive comments but the baseline allows ${allowance}. Run \`${baselineUpdateCommand}\` to lower it.`
          });
      }
    })
  });
}
