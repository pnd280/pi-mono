import type { MessageRenderer } from "@earendil-works/pi-coding-agent";
import { TUI_GLYPHS } from "@pi-mono/libs/tui/glyphs";
import { parseJobEnvelope } from "@pi-mono/utils/task-envelope";
import { OPEN_EVENT } from "pi-subagents/constants";
import { inactiveJobDetailsSchema, jobDetailsSchema } from "pi-subagents/details";
import { z } from "zod";

import type {
  BorrowedToolResult,
  DisplayProgress,
  InvocationPart,
  Outcome,
  ToolDisplayAdapter
} from "../../contracts.ts";

const argsSchema = z.strictObject({
  command: z.string().min(1),
  description: z.string().min(1),
  timeout: z.number().positive().optional(),
  hold_run: z.boolean().optional()
});
const parametersSchema = parameters(
  { command: "string", description: "string", timeout: "number", hold_run: "boolean" },
  ["command", "description"]
);
const abortArgsSchema = z.strictObject({ job_id: z.string().min(1) });
const abortParametersSchema = parameters({ job_id: "string" }, ["job_id"]);
const messageArgsSchema = z.object({ description: z.string(), command: z.string() });

type Inactive = z.infer<typeof inactiveJobDetailsSchema>;

type ResultMessage = Pick<Parameters<MessageRenderer>[0], "content" | "details">;

export function endedOutcome(state: string | undefined): Outcome | undefined {
  if (state === "failed") return "failure";

  return state === "cancelled" ? "cancelled" : undefined;
}

export function parameters(
  types: Record<string, "string" | "number" | "boolean">,
  required: readonly string[]
) {
  return z.object({
    type: z.literal("object"),
    properties: z.object(
      Object.fromEntries(
        Object.entries(types).map(([name, type]) => [name, z.object({ type: z.literal(type) })])
      )
    ),
    required: z
      .array(z.string())
      .refine((fields) => required.every((name) => fields.includes(name)))
  });
}

export const valueInvocation = (text: string | undefined, fallback: string): InvocationPart[] => [
  { kind: "value", text: text ?? fallback }
];

function expandedFields(id: string | undefined, timeout?: number): DisplayProgress["fields"] {
  return [
    ...(id ? [{ label: "job_id", value: id }] : []),
    ...(timeout === undefined ? [] : [{ label: "timeout", value: `${timeout}s` }])
  ];
}

export function times(details: {
  started_at: number;
  ended_at: number | null;
}): Pick<DisplayProgress, "startedAt" | "endedAt"> {
  return {
    startedAt: details.started_at,
    ...(details.ended_at === null ? {} : { endedAt: details.ended_at })
  };
}

function outcomeStatus({ outcome }: Inactive): NonNullable<DisplayProgress["status"]> {
  if (outcome === "completed")
    return { glyph: TUI_GLYPHS.outcome.success, text: "completed", tone: "success" };
  if (outcome === "failed")
    return { glyph: TUI_GLYPHS.outcome.failure, text: "failed", tone: "failure" };

  return { glyph: TUI_GLYPHS.outcome.cancelled, text: "cancelled", tone: "cancelled" };
}

function ending(details: Inactive): string {
  return [details.exit_code === null ? "" : `exit ${details.exit_code}`, details.error]
    .filter(Boolean)
    .join(" · ");
}

function openAction(_args: unknown, result?: BorrowedToolResult) {
  const details = jobDetailsSchema.safeParse(result?.details).data;

  return details
    ? {
        event: OPEN_EVENT,
        data: { job_id: details.job_id, binding_id: details.binding_id }
      }
    : undefined;
}

const envelopeText: NonNullable<ToolDisplayAdapter["textParts"]> = (text, _args, context) => {
  const details = jobDetailsSchema.safeParse(context.result.details).data;
  const body =
    details &&
    parseJobEnvelope(
      text,
      details.state === "inactive"
        ? { ...details, id: details.job_id }
        : { id: details.job_id, state: details.state }
    );

  return [{ kind: context.isError ? "error" : "output", text: body ?? text }];
};

const jobDisplayAdapter: ToolDisplayAdapter = {
  id: "pi-subagents:job",
  family: "invocation",
  supports: (args, result) =>
    argsSchema.safeParse(args).success && jobDetailsSchema.safeParse(result.details).success,
  invocation: (args) => valueInvocation(argsSchema.safeParse(args).data?.description, "Job"),
  textParts: envelopeText,
  action: openAction,
  progress: (value, result) => {
    const args = argsSchema.partial().safeParse(value).data;
    const details = jobDetailsSchema.safeParse(result?.details).data;
    if (!args || (result && !details)) return;

    if (!details)
      return {
        label: "Job",
        description: args.description ?? "…",
        identity: args.command ?? "",
        secondary: "",
        fields: expandedFields(undefined, args.timeout)
      };

    return {
      label: "Job",
      description: details.description,
      identity: details.command,
      status: {
        glyph: TUI_GLYPHS.returned.background,
        text: "returned; job continues in background",
        tone: "returned"
      },
      secondary: details.job_id.slice(0, 8),
      fields: expandedFields(details.job_id, args.timeout)
    };
  }
};

const jobAbortDisplayAdapter: ToolDisplayAdapter = {
  id: "pi-subagents:job_abort",
  family: "invocation",
  supports: (args, result) =>
    abortArgsSchema.safeParse(args).success &&
    inactiveJobDetailsSchema.safeParse(result.details).success,
  invocation: (args) => valueInvocation(abortArgsSchema.safeParse(args).data?.job_id, "Job"),
  textParts: envelopeText,
  action: openAction,
  progress: (value, result) => {
    const args = abortArgsSchema.partial().safeParse(value).data;
    const details = inactiveJobDetailsSchema.safeParse(result?.details).data;
    if (!args || (result && !details)) return;

    if (!details)
      return {
        label: "Job",
        description: args.job_id ?? "…",
        identity: "",
        secondary: "",
        fields: expandedFields(args.job_id)
      };

    return {
      label: "Job",
      description: details.description,
      identity: details.command,
      status:
        details.outcome === "cancelled"
          ? { glyph: TUI_GLYPHS.outcome.cancelled, text: "aborted", tone: "success" }
          : outcomeStatus(details),
      secondary: ending(details),
      ...times(details),
      fields: expandedFields(details.job_id)
    };
  }
};

export const jobResultDisplayAdapter: ToolDisplayAdapter = {
  id: "pi-subagents:job-result",
  family: "invocation",
  supports: (args, result) =>
    messageArgsSchema.safeParse(args).success &&
    inactiveJobDetailsSchema.safeParse(result.details).success,
  invocation: (args) => valueInvocation(messageArgsSchema.safeParse(args).data?.description, "Job"),
  outcome: (result) =>
    endedOutcome(inactiveJobDetailsSchema.safeParse(result.details).data?.outcome),
  textParts: envelopeText,
  action: openAction,
  progress: (_args, result) => {
    const details = inactiveJobDetailsSchema.safeParse(result?.details).data;
    if (!details) return;

    return {
      label: "Job",
      description: details.description,
      identity: details.command,
      status: outcomeStatus(details),
      secondary: [ending(details), `log: ${details.log_file}`].filter(Boolean).join(" · "),
      ...times(details),
      fields: expandedFields(details.job_id),
      resultPreview: true
    };
  }
};

export function messageResult({ content, details }: ResultMessage): BorrowedToolResult {
  return {
    content: typeof content === "string" ? [{ type: "text", text: content }] : content,
    details
  };
}

export function jobResultCard(message: ResultMessage) {
  const details = inactiveJobDetailsSchema.safeParse(message.details).data;

  return details
    ? {
        args: { description: details.description, command: details.command },
        result: messageResult(message)
      }
    : undefined;
}

export const jobAdapters = {
  job: [parametersSchema, jobDisplayAdapter],
  job_abort: [abortParametersSchema, jobAbortDisplayAdapter]
} as const;
