import type {
  ExtensionAPI,
  ExtensionContext,
  ToolDefinition
} from "@earendil-works/pi-coding-agent";
import { codemodeNoticeHook } from "@pi-mono/libs/codemode-notice";
import { notice } from "@pi-mono/libs/notices";
import { toToolSchema } from "@pi-mono/libs/tool-schema";
import { z } from "zod";

import { loadCompactConfig, selectRule, type CompactConfig } from "./config.ts";
import { bindNativeCompaction } from "./native.ts";
import { compactionResultType, renderOutcome } from "./outcome.ts";
import {
  compactAcknowledgement,
  compactArgsSchema,
  contextWindowArgsSchema,
  type CompactDetails
} from "./result.ts";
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

const contextWindowParameters = toToolSchema(z.object(contextWindowArgsSchema.shape));

const contextWindowOutput = toToolSchema(
  z
    .object({
      tokens: z.number().nullable(),
      contextWindow: z.number(),
      percent: z.number().nullable()
    })
    .nullable()
);

const compactParameters = toToolSchema(z.object(compactArgsSchema.shape));
const compactDescription = "Compact the session context";

function contextWindowTool(docs: string) {
  return {
    name: "context_window",
    label: "Context window",
    description: ["Inspect the session context", ...(docs ? [docs] : [])].join("\n\n"),
    parameters: contextWindowParameters,
    outputSchema: contextWindowOutput,
    async execute(_id, _args, _signal, _onUpdate, ctx) {
      const usage = ctx.getContextUsage();

      return {
        content: [
          {
            type: "text",
            text: usage === undefined ? "Context usage unavailable." : JSON.stringify(usage)
          }
        ],
        details: usage,
        structuredContent: usage === undefined ? null : { ...usage }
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
  pi.registerTool(contextWindowTool(""));
  let registeredDocs = "";
  let binding: ReturnType<typeof bindNativeCompaction> | undefined;
  let config: CompactConfig = {};
  let statusStep = 0;
  let unavailable = "pi-smart-compact is not bound to an active session.";

  const status = (ctx: ExtensionContext) =>
    statusStep
      ? contextStatus(ctx.sessionManager, ctx.getContextUsage(), ctx.model, statusStep)
      : undefined;

  const reset = () => {
    binding?.dispose();
    binding = undefined;
    config = {};
    statusStep = 0;
  };

  pi.on("session_start", (_event, ctx) => {
    reset();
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
        { config, registry: ctx.modelRegistry }
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "initialization failed.";
      unavailable = message.startsWith("pi-smart-compact: ")
        ? message
        : `pi-smart-compact: ${message}`;
      notice(ctx, unavailable, "error");
    }

    if (docs === registeredDocs) return;
    registeredDocs = docs;
    const active = pi.getActiveTools();
    pi.registerTool(contextWindowTool(docs));
    const now = pi.getActiveTools();
    if (now.some((name) => !active.includes(name)))
      pi.setActiveTools(now.filter((name) => active.includes(name)));
  });
  pi.on("before_agent_start", (_event, ctx) => {
    const message = status(ctx);

    return message && { message };
  });
  pi.on("turn_end", (event, ctx) => {
    if (event.outcome !== "completed" || event.entries.some((entry) => entry.type === "compaction"))
      return undefined;
    const message = status(ctx);

    return message && { entries: [...event.entries, { type: "custom_message", ...message }] };
  });
  pi.on("session_compact", (_event, ctx) => updateCompactionStatus(ctx));
  pi.on("session_tree", (_event, ctx) => updateCompactionStatus(ctx));
  pi.on("turn_start", (_event, ctx) => updateCompactionStatus(ctx));
  pi.on("agent_settled", (_event, ctx) => {
    binding?.clear();
    updateCompactionStatus(ctx);
  });
  pi.on("session_shutdown", (_event, ctx) => {
    reset();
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
      binding.request(args.instructions, signal);
      const { model } = ctx;
      const rule = model && selectRule(config, model);
      const details: CompactDetails =
        model && rule?.model
          ? {
              scheduled: true,
              modelOverride: rule.model,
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
