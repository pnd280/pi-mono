import type {
  AgentToolUpdateCallback,
  ExtensionToolContext,
  ToolDefinition
} from "@earendil-works/pi-coding-agent";
import { toToolSchema } from "@pi-mono/libs/tool-schema";
import { formatTaskEnvelope } from "@pi-mono/utils/task-envelope";

import { forwardDialog } from "../child/dialogs.ts";
import type { Template } from "../config.ts";
import {
  abortInputSchema,
  launchArgItems,
  toolInputSchema,
  type AbortInput,
  type ToolDetails,
  type ToolInput
} from "../contract.ts";
import { childNotices, taskResult } from "../result.ts";
import { INTERRUPTED_WARNING, type Submission, type Tasks } from "./registry.ts";
import { createRenderers, type CardState } from "./render.ts";
import { checkLaunchArgs, maskSecrets } from "./tool-schema.ts";

const toolParameters = toToolSchema(toolInputSchema);

const abortParameters = toToolSchema(abortInputSchema);

const PROGRESS_INTERVAL_MS = 1_000;

const ABORT_REASON = "Cancelled by supervisor";

const GUIDED = ["model", "thinking", "background"] as const;

export function templateGuidance(templates: ReadonlyMap<string, Template>): string {
  if (!templates.size) return "";

  return [
    "Templates:",
    ...[...templates].map(([name, template]) => {
      const values = GUIDED.filter((key) => template[key] !== undefined).map(
        (key) => `${key}: ${template[key]}`
      );

      return [
        `- ${name}: ${template.description}`,
        ...(values.length ? [values.join(" · ")] : []),
        ...(template.launchArgs.length
          ? [`launch_args: ${launchArgItems(maskSecrets(template.launchArgs)).join(" ")}`]
          : [])
      ].join("\n  ");
    })
  ].join("\n");
}

function toolGuidance(docs: string, templates: string): string {
  return [
    "Launch an agent in a separate Pi process. You receive only its final message.",
    "Each new task has a fresh conversation. Supply a detailed prompt, the expected final answer, whether to write code or research, and relevant verification commands.",
    "Children share your working directory, so parallel tasks must not edit the same files. Launch independent tasks concurrently with multiple tool calls.",
    "Use task_id to continue a task with its previous context, or to send input to an active task.",
    ...(templates ? [templates] : []),
    ...(docs ? [docs] : [])
  ].join("\n\n");
}

const BACKGROUND_STARTED = [
  "The task is working in the background. Its result arrives automatically when it finishes.",
  "Do not sleep, poll, or ask the task for status. Do not repeat its work or work on the files or topics that it uses.",
  "Related results can arrive in different turns. Wait for all the results you need before you act on them or give a final answer.",
  "Meanwhile, work on something else, or end this turn with a brief progress update. The run continues automatically as results arrive."
].join("\n");

const INPUT_IGNORED = ["model", "thinking", "background", "launch_args", "template"] as const;

function ignoredWarning(request: ToolInput, result: Submission): string | undefined {
  if (result.kind === "input") {
    const ignored = INPUT_IGNORED.filter((name) => request[name] !== undefined);

    return ignored.length
      ? `Warning: ignored ${ignored.join(", ")}: the task is running`
      : undefined;
  }

  return request.delivery === undefined
    ? undefined
    : "Warning: ignored delivery: the task was not running";
}

function toolResult(request: ToolInput, result: Submission) {
  const ignored = ignoredWarning(request, result);
  if (result.kind === "input")
    return taskResult({
      details: result.details,
      body: result.details.background
        ? "Additional context sent to the running background task."
        : "Additional context sent to the running foreground task. Its original call will return the final result.",
      summary: result.details.background ? "Background task updated" : "Foreground task updated",
      notice: ignored
    });
  const warning =
    [ignored, result.interrupted ? INTERRUPTED_WARNING : undefined, childNotices(result.notices)]
      .filter(Boolean)
      .join("\n") || undefined;

  const background = result.kind === "background";

  return taskResult({
    details: result.details,
    body: background ? BACKGROUND_STARTED : result.text,
    summary: background ? "Background task started" : undefined,
    notice: warning
  });
}

export function createSubagentTool({
  current,
  open,
  delegated,
  docs,
  templates
}: {
  current: () => Promise<Tasks>;
  open: (id: string, binding: string) => void;
  delegated: () => void;
  docs: string;
  templates: string;
}) {
  return {
    name: "subagent",
    label: "Subagent",
    exposure: "model-only",
    executionMode: "parallel",
    description: toolGuidance(docs, templates),
    parameters: toolParameters,
    ...createRenderers(open),
    async execute(
      _id: string,
      raw: ToolInput,
      signal: AbortSignal | undefined,
      onUpdate: AgentToolUpdateCallback<ToolDetails> | undefined,
      ctx: ExtensionToolContext
    ) {
      const parsed = toolInputSchema.safeParse(raw);
      if (!parsed.success) throw new Error("Invalid subagent parameters");
      checkLaunchArgs(parsed.data.launch_args ?? []);
      const tasks = await current();
      let details: ToolDetails | undefined;
      let timer: ReturnType<typeof setInterval> | undefined;

      const update = () => {
        if (!details || !tasks.activeBinding) return;
        onUpdate?.({ content: [], details: { ...details } });
      };

      try {
        return toolResult(
          parsed.data,
          await tasks.submit(parsed.data, {
            ...(signal ? { signal } : {}),
            onChange: (next) => {
              details = next;

              if (next.state !== "queued" && !timer) {
                delegated();
                timer = setInterval(update, PROGRESS_INTERVAL_MS);
              }

              update();
            },
            onUIRequest: (request, description, dialogSignal) =>
              forwardDialog(request, description, ctx.ui, dialogSignal)
          })
        );
      } finally {
        clearInterval(timer);
      }
    }
  } satisfies ToolDefinition<typeof toolParameters, ToolDetails, CardState>;
}

export function createAbortTool(
  current: () => Promise<Tasks>,
  open: (id: string, binding: string) => void
) {
  return {
    name: "subagent_abort",
    label: "Abort subagent",
    exposure: "model-only",
    executionMode: "parallel",
    description:
      "Abort an active task only when its result is no longer needed. You do not receive its result. Resume its session later with the same task_id.",
    parameters: abortParameters,
    ...createRenderers(open, "subagent_abort"),
    async execute(_id: string, raw: AbortInput) {
      const parsed = abortInputSchema.safeParse(raw);
      if (!parsed.success) throw new Error("Invalid subagent_abort parameters");
      const { task_id } = parsed.data;
      const tasks = await current();
      const { details } = await tasks.abort(task_id, { reason: ABORT_REASON, drop: true });

      return {
        content: [
          {
            type: "text" as const,
            text: formatTaskEnvelope({
              id: task_id,
              state: "cancelled",
              body: "The task is aborted."
            })
          }
        ],
        details
      };
    }
  } satisfies ToolDefinition<typeof abortParameters, ToolDetails, CardState>;
}
