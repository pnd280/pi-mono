import type {
  ExtensionAPI,
  ExtensionContext,
  ToolDefinition
} from "@earendil-works/pi-coding-agent";
import { codemodeNoticeHook } from "@pi-mono/libs/codemode-notice";
import { toToolSchema } from "@pi-mono/libs/tool-schema";
import { displayText } from "@pi-mono/libs/tui/terminal-text";
import { z } from "zod";

import { loadCompactConfig, selectRule, type CompactConfig } from "./config.ts";
import { bindNativeCompaction } from "./native.ts";
import { compactionResultType, renderOutcome } from "./outcome.ts";
import { compactAcknowledgement, type CompactDetails } from "./result.ts";
import { contextStatus } from "./status.ts";
import { selectSummaryModel } from "./summarize.ts";
import {
  renderSummaryModel,
  summaryModelEntryType,
  type SummaryModelEntry
} from "./summary-model-entry.ts";

const compactionStatusKey = "pi-smart-compact.compactions";

function updateCompactionStatus(ctx: ExtensionContext) {
  if (ctx.mode !== "tui") return;

  const count = ctx.sessionManager
    .getBranch()
    .filter((entry) => entry.type === "compaction").length;

  ctx.ui.setStatus(
    compactionStatusKey,
    count > 0 ? ctx.ui.theme.fg("dim", `compacted ${count}×`) : undefined
  );
}

const contextWindowParameters = toToolSchema(z.object({}));

const compactInput = z.object({
  instructions: z.string().describe("What to preserve or emphasize in the summary.").optional()
});

const compactParameters = toToolSchema(compactInput);
const compactDescription = "Compact the session context";

/** Configured `docs` follow the built-in description. */
function contextWindowTool(docs: string) {
  return {
    name: "context_window",
    label: "Context window",
    description: ["Inspect the session context", ...(docs ? [docs] : [])].join("\n\n"),
    parameters: contextWindowParameters,
    async execute(_id, _args, _signal, _onUpdate, ctx) {
      const usage = ctx.getContextUsage();

      return {
        content: [
          {
            type: "text",
            text: usage === undefined ? "Context usage unavailable." : JSON.stringify(usage)
          }
        ],
        details: usage
      };
    }
  } satisfies ToolDefinition<
    typeof contextWindowParameters,
    ReturnType<ExtensionContext["getContextUsage"]>
  >;
}

export default function smartCompact(pi: ExtensionAPI) {
  pi.registerEntryRenderer(summaryModelEntryType, renderSummaryModel);
  pi.registerMessageRenderer(compactionResultType, renderOutcome);
  // Registered at load so Pi activates it before session_start handlers, such as profiles, choose the active tools. Without a replacing `--tools` list, the session_start registration only replaces the description. With one, any registration reactivates every listed tool; a profile still wins because lifecycle startup commits run after every session_start handler.
  pi.registerTool(contextWindowTool(""));
  let binding: ReturnType<typeof bindNativeCompaction> | undefined;
  let config: CompactConfig = {};
  let statusStep = 0;
  let unavailable = "pi-smart-compact is not bound to an active session.";

  const status = (ctx: ExtensionContext) =>
    statusStep
      ? contextStatus(ctx.sessionManager, ctx.getContextUsage(), ctx.model, statusStep)
      : undefined;

  pi.on("session_start", (_event, ctx) => {
    binding?.dispose();
    binding = undefined;
    config = {};
    statusStep = 0;
    let docs = "";
    updateCompactionStatus(ctx);

    try {
      ({
        docs = "",
        statusStep = 0,
        ...config
      } = loadCompactConfig(ctx.cwd, {
        projectTrusted: ctx.isProjectTrusted()
      }));
      binding = bindNativeCompaction(
        ctx.sessionManager,
        (entry) => pi.appendEntry<SummaryModelEntry>(summaryModelEntryType, entry),
        Object.keys(config).length ? { config, registry: ctx.modelRegistry } : undefined
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "initialization failed.";
      unavailable = message.startsWith("pi-smart-compact: ")
        ? message
        : `pi-smart-compact: ${message}`;
      // Rethrowing makes Pi render the full stack; the prefixed message alone is actionable.
      if (ctx.hasUI) ctx.ui.notify(displayText(unavailable), "error");
    }

    // Settings are read here, after project trust is known; this replaces the description.
    pi.registerTool(contextWindowTool(docs));
  });
  // The two points where the model's next response can still act on a status: before a run's first request, and after each response.
  pi.on("before_agent_start", (_event, ctx) => {
    const message = status(ctx);

    return message && { message };
  });
  pi.on("turn_end", (event, ctx) => {
    // Usage is read from the saved branch, so it predates a compaction that an earlier handler proposed. A status saved after that compaction would carry the old count and hide the boundaries below it.
    if (event.outcome !== "completed" || event.entries.some((entry) => entry.type === "compaction"))
      return undefined;
    const message = status(ctx);

    return message && { entries: [...event.entries, { type: "custom_message", ...message }] };
  });
  // session_compact fires only after a compaction entry is persisted, so failures never count.
  pi.on("session_compact", (_event, ctx) => updateCompactionStatus(ctx));
  pi.on("session_tree", (_event, ctx) => updateCompactionStatus(ctx));
  // Boundary-proposed compactions persist without session_compact, after their handlers finish.
  pi.on("turn_start", (_event, ctx) => updateCompactionStatus(ctx));
  pi.on("agent_settled", (_event, ctx) => {
    binding?.clear();
    updateCompactionStatus(ctx);
  });
  pi.on("session_shutdown", (_event, ctx) => {
    binding?.dispose();
    binding = undefined;
    config = {};
    statusStep = 0;
    if (ctx.mode === "tui") ctx.ui.setStatus(compactionStatusKey, undefined);
  });
  pi.registerTool({
    name: "compact",
    exposure: "model-only",
    label: "Compact context",
    description: compactDescription,
    parameters: compactParameters,
    prepareLoadout: codemodeNoticeHook("compact", compactDescription),
    async execute(_id, args, signal, _onUpdate, ctx) {
      if (!binding) throw new Error(unavailable);
      const parsed = compactInput.safeParse(args);
      if (!parsed.success) throw new Error("Invalid compact parameters");
      binding.request(parsed.data.instructions, signal);
      const { model } = ctx;
      const rule = model && selectRule(config, model);
      const modelOverride = rule?.model;
      const details: CompactDetails =
        model && modelOverride
          ? {
              scheduled: true,
              modelOverride,
              thinkingLevel: selectSummaryModel(rule, ctx.modelRegistry, {
                model,
                thinkingLevel: pi.getThinkingLevel()
              }).thinkingLevel
            }
          : { scheduled: true };

      return {
        content: [{ type: "text", text: compactAcknowledgement }],
        details
      };
    }
  });
}
