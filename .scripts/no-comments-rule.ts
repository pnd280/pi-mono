import { defineRule } from "vite-plus/lint/plugins";

import { deletableComments } from "./comments.ts";

export const noCommentsRule = defineRule({
  create: (context) => ({
    Program() {
      for (const comment of deletableComments(context.sourceCode.getAllComments()))
        context.report({
          loc: comment.loc,
          message:
            "Delete the comment and let names and structure carry the meaning. Record a constraint the code cannot carry as docs/documentation.md says. Fix a hack instead of excusing it."
        });
    }
  })
});
