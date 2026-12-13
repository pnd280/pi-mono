import type {
  ExtensionAPI,
  ExtensionContext,
  NormalizedBuildSystemPromptOptions
} from "@earendil-works/pi-coding-agent";
import { notice } from "@pi-mono/libs/notices";

import { loadRewriteConfig } from "./config.ts";
import { collapseDocs } from "./docs-collapse.ts";
import { rewriteSection } from "./rules.ts";

export default function syspromptRewrite(pi: ExtensionAPI): void {
  let config: ReturnType<typeof loadRewriteConfig> | undefined;
  let runPromptOptions: NormalizedBuildSystemPromptOptions | undefined;

  const warn = (ctx: ExtensionContext, warning: string): void => {
    notice(ctx, `pi-sysprompt-rewrite: ${warning}`, "warning");
  };

  pi.on("session_start", (_event, ctx) => {
    config = loadRewriteConfig({ cwd: ctx.cwd, projectTrusted: ctx.isProjectTrusted() });

    for (const warning of config.warnings) warn(ctx, warning);
  });

  pi.on("before_agent_start", (event) => {
    runPromptOptions = event.systemPromptOptions;
  });

  pi.on("context_with_system", async (event, ctx) => {
    const rules = config?.rules ?? [];
    const docsFile =
      runPromptOptions?.forceSystemPrompt === undefined ? config?.docsFile : undefined;
    const sectionsList = [];

    for (const message of event.messages) {
      if (message.role !== "system" || !message.sections) continue;

      if (docsFile) sectionsList.push(message.sections);

      for (const [name, content] of Object.entries(message.sections)) {
        if (typeof content === "string") {
          message.sections[name] = rewriteSection(rules, name, content);
        }
      }
    }

    if (config && docsFile) {
      const warning = await collapseDocs(sectionsList, docsFile);

      if (warning !== undefined) {
        config.docsFile = undefined;
        warn(ctx, warning);
      }
    }

    return { messages: event.messages };
  });
}
