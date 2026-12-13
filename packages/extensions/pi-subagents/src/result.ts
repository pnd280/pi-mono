import type { Usage } from "@earendil-works/pi-ai";
import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  truncateHead,
  type SessionStats,
  type UsageRecord
} from "@earendil-works/pi-coding-agent";
import { sliceTerminalText } from "@pi-mono/libs/tui/terminal-text";
import { formatJobEnvelope, formatTaskEnvelope } from "@pi-mono/utils/task-envelope";
import { utf8Prefix } from "@pi-mono/utils/utf8";

import type { ModelIdentity } from "./child/run.ts";
import {
  JOB_RESULT_MESSAGE,
  RESULT_MESSAGE,
  type JobDetails,
  type JobRecord,
  type ToolDetails
} from "./contract.ts";
import type { ResultMessage } from "./delivery.ts";

const RUN_USAGE_KIND = "pi-subagents.run";

export function boundedText(text: string, maxBytes = DEFAULT_MAX_BYTES): string {
  const result = truncateHead(text, { maxLines: DEFAULT_MAX_LINES, maxBytes });
  if (!result.truncated) return result.content;
  const content = result.firstLineExceedsLimit
    ? utf8Prefix(text.split("\n", 1)[0] ?? "", maxBytes)
    : result.content;

  return `${content}\n[Text truncated]`;
}

export function usageDifference(start: SessionStats, end: SessionStats): Usage {
  return {
    input: end.tokens.input - start.tokens.input,
    output: end.tokens.output - start.tokens.output,
    cacheRead: end.tokens.cacheRead - start.tokens.cacheRead,
    cacheWrite: end.tokens.cacheWrite - start.tokens.cacheWrite,
    totalTokens: end.tokens.total - start.tokens.total,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: end.cost - start.cost }
  };
}

export function runUsage(
  start: SessionStats | undefined,
  end: SessionStats | undefined,
  model: ModelIdentity | undefined,
  note: string
): UsageRecord | undefined {
  if (!start || !end || !model) return undefined;
  const usage = usageDifference(start, end);
  if (!usage.totalTokens && !usage.cost.total) return undefined;

  return { kind: RUN_USAGE_KIND, provider: model.provider, model: model.model, usage, note };
}

export function detailsUsage(usage?: Usage): ToolDetails["usage"] {
  return {
    input: usage?.input ?? 0,
    output: usage?.output ?? 0,
    cache_read: usage?.cacheRead ?? 0,
    cache_write: usage?.cacheWrite ?? 0,
    cost: usage?.cost.total ?? 0
  };
}

export function sumUsage(a: ToolDetails["usage"], b: ToolDetails["usage"]): ToolDetails["usage"] {
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cache_read: a.cache_read + b.cache_read,
    cache_write: a.cache_write + b.cache_write,
    cost: a.cost + b.cost
  };
}

const ERROR_LINE_MAX = 512;

export function firstLine(text: string, max = ERROR_LINE_MAX): string {
  const line =
    text
      .split("\n")
      .find((part) => part.trim())
      ?.trim() ?? "";
  const kept = sliceTerminalText(line, 0, max).text;

  return kept.length < line.length ? `${kept}…` : line;
}

export function childNotices(notices: readonly string[]): string | undefined {
  if (!notices.length) return undefined;

  return ["Notices from the task's Pi process:", ...notices.map((line) => `- ${line}`)].join("\n");
}

export function taskResult({
  details: input,
  body,
  summary,
  notice
}: {
  details: ToolDetails;
  body: string;
  summary?: string | undefined;
  notice?: string | undefined;
}) {
  const error = input.state === "failed" || input.state === "cancelled";
  const reason = error ? firstLine(body) : "";
  const details = reason ? { ...input, error: reason } : input;

  return {
    content: [
      {
        type: "text" as const,
        text: formatTaskEnvelope({
          id: details.task_id,
          state: details.state,
          summary: summary && boundedText(summary),
          body: boundedText(notice ? `${notice}\n\n${body}` : body)
        })
      }
    ],
    details,
    ...(error ? { isError: true } : {})
  };
}

export function jobText(record: JobRecord, body: string, summary?: string): string {
  const common = { id: record.job_id, summary, body };

  return formatJobEnvelope(
    record.state === "inactive"
      ? { ...common, state: record.state, outcome: record.outcome, exit_code: record.exit_code }
      : { ...common, state: record.state }
  );
}

export function taskResultMessage({
  details,
  text,
  notices,
  outcome
}: {
  details: ToolDetails;
  text: string;
  notices: readonly string[];
  outcome: string;
}): ResultMessage {
  const result = taskResult({
    details,
    body: text,
    summary: `Background task ${outcome}: ${details.description}`,
    notice: childNotices(notices)
  });

  return {
    customType: RESULT_MESSAGE,
    display: true,
    content: result.content,
    details: result.details
  };
}

export function jobResultMessage(
  details: JobDetails & { state: "inactive" },
  output: string,
  stated: boolean
): ResultMessage {
  const body = [
    output.trimEnd(),
    !stated && details.error && `Error: ${details.error}`,
    `Log file: ${details.log_file}`
  ]
    .filter(Boolean)
    .join("\n\n");

  return {
    customType: JOB_RESULT_MESSAGE,
    display: true,
    content: [
      {
        type: "text",
        text: jobText(details, body, `Background job ${details.outcome}: ${details.description}`)
      }
    ],
    details
  };
}
