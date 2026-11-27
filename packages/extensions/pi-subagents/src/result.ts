import type { Usage } from "@earendil-works/pi-ai";
import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  truncateHead,
  type SessionStats
} from "@earendil-works/pi-coding-agent";
import { sliceTerminalText } from "@pi-mono/libs/tui/terminal-text";
import { formatJobEnvelope, formatTaskEnvelope } from "@pi-mono/utils/task-envelope";
import { utf8Prefix } from "@pi-mono/utils/utf8";

import type { JobRecord, ToolDetails } from "./details.ts";

/** Text within the limits; unlike Pi's `truncateHead`, a first line over the byte limit keeps its start. */
export function boundedText(
  text: string,
  maxLines = DEFAULT_MAX_LINES,
  maxBytes = DEFAULT_MAX_BYTES
): string {
  const result = truncateHead(text, { maxLines, maxBytes });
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

/** The first non-empty line of a result, as a failed or cancelled run's error, at most `max` long. */
export function firstLine(text: string, max = ERROR_LINE_MAX): string {
  const line =
    text
      .split("\n")
      .find((part) => part.trim())
      ?.trim() ?? "";
  const kept = sliceTerminalText(line, 0, max).text;

  return kept.length < line.length ? `${kept}…` : line;
}

/** A call or message result. `notice` precedes the body; the error comes from the body alone. */
export function taskResult({
  details: input,
  body,
  usage,
  summary,
  notice
}: {
  details: ToolDetails;
  body: string;
  usage?: Usage | undefined;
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
    ...(error ? { isError: true } : {}),
    ...(usage ? { usage } : {})
  };
}

/** The model-facing `<job>` text of a call result or a result message. */
export function jobText(record: JobRecord, body: string, summary?: string): string {
  return formatJobEnvelope(
    record.state === "inactive"
      ? {
          id: record.job_id,
          state: record.state,
          outcome: record.outcome,
          exit_code: record.exit_code,
          summary,
          body
        }
      : { id: record.job_id, state: record.state, summary, body }
  );
}
