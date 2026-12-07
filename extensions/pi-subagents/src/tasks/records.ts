import type { Usage } from "@earendil-works/pi-ai";
import {
  calculateContextTokens,
  type JsonAgentSessionEvent,
  type SessionEntry,
  type SessionStats
} from "@earendil-works/pi-coding-agent";
import { MODEL_THINKING_LEVELS } from "@pi-mono/utils/thinking-levels";
import { z } from "zod";

import { END_ENTRY, RUN_ENTRY } from "../constants.ts";
import { usageSchema } from "../details.ts";
import { withinRecordLimit } from "../history/record-limit.ts";
import { detailsUsage, firstLine, sumUsage } from "../result.ts";

const id = z.string().min(1).max(1024);
const outcome = z.enum(["completed", "failed", "cancelled"]);
const contextSchema = z.object({ tokens: z.number().nullable(), window: z.number() });

export const runRecordSchema = z.object({
  task_id: id,
  run_id: id,
  previous_run_id: id.nullable(),
  session_file: z.string().min(1),
  session_id: id,
  description: z.string(),
  model: z.string(),
  thinking: z.enum(MODEL_THINKING_LEVELS),
  launch_args: z.array(z.string()).default([]),
  background: z.boolean(),
  started_at: z.number()
});

export const endRecordSchema = z.object({
  run_id: id,
  outcome,
  error: z.string().optional(),
  ended_at: z.number(),
  usage: usageSchema.optional(),
  context: contextSchema.optional(),
  cache_hit: z.number().optional(),
  model: z.string(),
  thinking: z.string(),
  background: z.boolean()
});

export type RunRecord = z.infer<typeof runRecordSchema>;

export type EndRecord = z.infer<typeof endRecordSchema>;

const fields = {
  task_id: id,
  parent_task_id: id.nullable(),
  run_id: id,
  description: z.string(),
  session_file: z.string().min(1),
  session_id: id,
  model: z.string(),
  thinking: z.string(),
  requested_model: z.string(),
  requested_thinking: runRecordSchema.shape.thinking,
  requested_launch_args: z.array(z.string()),
  background: z.boolean(),
  started_at: z.number(),
  ended_at: z.number().nullable(),
  usage: usageSchema.optional(),
  context: contextSchema.optional(),
  cache_hit: z.number().optional(),
  error: z.string().optional()
};

export const taskRecordSchema = z.discriminatedUnion("state", [
  z.object({ ...fields, state: z.literal("active"), outcome: z.null() }),
  z.object({ ...fields, state: z.literal("inactive"), outcome })
]);

export type TaskRecord = z.infer<typeof taskRecordSchema>;

function contextOf(stats: SessionStats | undefined): Pick<TaskRecord, "context"> {
  const usage = stats?.contextUsage;

  return usage ? { context: { tokens: usage.tokens, window: usage.contextWindow } } : {};
}

function liveContext(
  context: TaskRecord["context"],
  event: JsonAgentSessionEvent
): TaskRecord["context"] {
  if (!context) return context;
  if (event.type === "compaction_end") return event.result ? { ...context, tokens: null } : context;
  if (event.type !== "message_end") return context;
  const { message } = event;
  if (message.role !== "assistant") return context;
  if (message.stopReason === "error" || message.stopReason === "aborted") return context;
  const tokens = calculateContextTokens(message.usage);

  return tokens > 0 ? { ...context, tokens } : context;
}

export function startRun(
  run: RunRecord,
  parent: string | null,
  previous?: TaskRecord,
  launch?: { model: string; thinking: string; stats?: SessionStats }
): TaskRecord {
  const common = {
    task_id: run.task_id,
    parent_task_id: parent,
    run_id: run.run_id,
    description: run.description,
    session_file: run.session_file,
    session_id: run.session_id,
    model: launch?.model ?? run.model,
    thinking: launch?.thinking ?? run.thinking,
    requested_model: run.model,
    requested_thinking: run.thinking,
    requested_launch_args: run.launch_args,
    background: run.background,
    started_at: run.started_at,
    ended_at: null,
    ...(previous?.usage ? { usage: previous.usage } : {}),
    ...(previous?.context ? { context: previous.context } : {}),
    ...contextOf(launch?.stats),
    ...(previous?.cache_hit === undefined ? {} : { cache_hit: previous.cache_hit })
  };

  return launch
    ? { ...common, state: "active", outcome: null }
    : { ...common, state: "inactive", outcome: "cancelled" };
}

export function applyEvent(record: TaskRecord, event: JsonAgentSessionEvent): TaskRecord {
  if (event.type === "thinking_level_changed")
    return event.level === record.thinking ? record : { ...record, thinking: event.level };
  const context = liveContext(record.context, event);
  let next = context && context !== record.context ? { ...record, context } : record;
  if (event.type === "entry_appended")
    return event.entry.type === "usage"
      ? { ...next, usage: sumUsage(next.usage ?? detailsUsage(), detailsUsage(event.entry.usage)) }
      : next;
  if (event.type !== "message_end") return next;
  const message = event.message;

  if (message.role === "assistant" && message.stopReason !== "error") {
    const model = `${message.provider}/${message.model}`;
    const thinking = message.thinkingLevel ?? record.thinking;
    if (model !== record.model || thinking !== record.thinking) next = { ...next, model, thinking };
  }

  const usage: Usage | undefined =
    message.role === "assistant" || message.role === "toolResult" ? message.usage : undefined;
  if (!usage) return next;
  const prompt = usage.input + usage.cacheRead + usage.cacheWrite;

  return {
    ...next,
    usage: sumUsage(next.usage ?? detailsUsage(), detailsUsage(usage)),
    ...(message.role === "assistant" && prompt > 0
      ? { cache_hit: (usage.cacheRead / prompt) * 100 }
      : {})
  };
}

export function stopRun(record: TaskRecord): TaskRecord {
  return { ...record, state: "inactive", outcome: "cancelled" };
}

export function endRecord(
  record: TaskRecord,
  result: { outcome: EndRecord["outcome"]; text: string; usageEnd?: SessionStats },
  usage: TaskRecord["usage"],
  endedAt: number
): EndRecord {
  const error = result.outcome === "completed" ? undefined : firstLine(result.text) || undefined;
  const context = contextOf(result.usageEnd).context ?? record.context;

  return {
    run_id: record.run_id,
    outcome: result.outcome,
    ...(error ? { error } : {}),
    ended_at: endedAt,
    ...(usage ? { usage } : {}),
    ...(context ? { context } : {}),
    ...(record.cache_hit === undefined ? {} : { cache_hit: record.cache_hit }),
    model: record.model,
    thinking: record.thinking,
    background: record.background
  };
}

export function endRun(task: TaskRecord, end: EndRecord): TaskRecord {
  const { error: _error, ...rest } = task;

  return {
    ...rest,
    model: end.model,
    thinking: end.thinking,
    background: end.background,
    ended_at: end.ended_at,
    ...(end.usage ? { usage: task.usage ? sumUsage(task.usage, end.usage) : end.usage } : {}),
    ...(end.context ? { context: end.context } : {}),
    ...(end.cache_hit === undefined ? {} : { cache_hit: end.cache_hit }),
    ...(end.error ? { error: end.error } : {}),
    state: "inactive",
    outcome: end.outcome
  };
}

export function taskHistory(
  entries: readonly SessionEntry[],
  parent: string | null
): Map<string, TaskRecord> {
  const tasks = new Map<string, TaskRecord>();

  for (const entry of entries) {
    if (
      entry.type !== "custom" ||
      (entry.customType !== RUN_ENTRY && entry.customType !== END_ENTRY) ||
      !withinRecordLimit(entry.data)
    )
      continue;

    if (entry.customType === RUN_ENTRY) {
      const run = runRecordSchema.safeParse(entry.data).data;
      if (!run) continue;
      const previous = tasks.get(run.task_id);
      if (
        previous &&
        (previous.session_file !== run.session_file || previous.session_id !== run.session_id)
      )
        continue;
      tasks.set(run.task_id, startRun(run, parent, previous));
    } else {
      const end = endRecordSchema.safeParse(entry.data).data;
      const task = end && [...tasks.values()].find((item) => item.run_id === end.run_id);
      if (end && task?.ended_at === null) tasks.set(task.task_id, endRun(task, end));
    }
  }

  return tasks;
}
