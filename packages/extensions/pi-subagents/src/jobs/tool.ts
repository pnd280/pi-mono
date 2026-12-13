import type { ExtensionToolContext, Theme, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { type Component } from "@earendil-works/pi-tui";
import { toToolSchema } from "@pi-mono/libs/tool-schema";
import { TUI_GLYPHS } from "@pi-mono/libs/tui/glyphs";
import { displayText, sliceTerminalText } from "@pi-mono/libs/tui/terminal-text";
import { displayLine, wrapRows, clipToWidth } from "@pi-mono/libs/tui/text-budget";
import { parseJobEnvelope } from "@pi-mono/utils/task-envelope";
import { z } from "zod";

import {
  jobAbortInputSchema,
  jobDetailsSchema,
  jobInputSchema,
  type JobAbortInput,
  type JobDetails,
  type JobInput
} from "../contract.ts";
import { jobText } from "../result.ts";
import {
  clickable,
  elapsed,
  field,
  shortId,
  type CardState,
  type Result
} from "../tasks/render.ts";
import { Wrapped } from "../wrapped-lines.ts";
import type { Jobs } from "./registry.ts";

const jobParameters = toToolSchema(jobInputSchema);

const jobAbortParameters = toToolSchema(jobAbortInputSchema);

type Kind = "job" | "job_abort";

type Definition = ToolDefinition<ToolDefinition["parameters"], JobDetails, CardState>;

type Renderers = Required<Pick<Definition, "renderCall" | "renderResult">>;

const argsSchema = z.object({
  description: z.string().optional(),
  command: z.string().optional(),
  job_id: z.string().optional()
});

const LABEL_WIDTH = 9;
const COMMAND_LINES = 10;

const card = (render: (width: number) => string[]): Component => ({ render, invalidate() {} });

const fit = (rows: string[], width: number) => rows.map((row) => clipToWidth(row, width, ""));

const line = (theme: Theme, width: number, label: string, value: string) =>
  field(theme, label, value, { width, labelWidth: LABEL_WIDTH });

function status(kind: Kind, details: JobDetails): { text: string; color: "accent" | "success" } {
  if (kind === "job" || details.state === "active")
    return {
      text: `${TUI_GLYPHS.returned.background} returned; job continues in background`,
      color: "accent"
    };
  const time =
    details.ended_at === null ? "" : ` after ${elapsed(details.started_at, details.ended_at)}`;

  return details.outcome === "cancelled"
    ? { text: `${TUI_GLYPHS.outcome.cancelled} aborted${time}`, color: "success" }
    : { text: `already ${details.outcome}${time}`, color: "success" };
}

function callRows(
  kind: Kind,
  args: unknown,
  expanded: boolean,
  theme: Theme
): (width: number) => string[] {
  const parsed = argsSchema.safeParse(args).data ?? {};
  const label = displayLine((kind === "job" ? parsed.description : parsed.job_id) ?? "") || "…";
  const lines =
    kind === "job" && parsed.command
      ? displayText(sliceTerminalText(parsed.command, 0, 16 * 1024).text).split("\n")
      : [];
  const shown = lines.slice(0, expanded ? COMMAND_LINES : 1);
  const rest = new Wrapped(shown.slice(1));

  return (width) => {
    const labelWidth = width >= LABEL_WIDTH + 2 ? LABEL_WIDTH : 0;
    const pad = " ".repeat(labelWidth);
    const rows = wrapRows(
      `${theme.fg("toolTitle", theme.bold(kind))} ${theme.fg("toolTitle", label)}`,
      width
    );
    if (shown[0] !== undefined)
      rows.push(...line(theme, width, "command", theme.fg("toolOutput", shown[0])));
    rows.push(
      ...rest
        .rows(Math.max(1, width - labelWidth))
        .map((row) => `${pad}${theme.fg("toolOutput", row)}`)
    );
    if (shown.length < lines.length) rows.push(`${pad}${theme.fg("dim", "…")}`);

    return fit(rows, width);
  };
}

function resultRows(
  kind: Kind,
  result: Result,
  details: JobDetails | undefined,
  expanded: boolean,
  error: boolean,
  theme: Theme
): (width: number) => string[] {
  const text = result.content
    .flatMap((block) => (block.type === "text" && block.text !== undefined ? [block.text] : []))
    .join("\n");

  if (!details) {
    if (!error) return () => [];
    const reason = displayLine(text.split("\n")[0] ?? "");

    return (width) =>
      fit(
        [
          ...line(
            theme,
            width,
            "status",
            theme.fg("error", `${TUI_GLYPHS.outcome.failure} failed`)
          ),
          ...line(theme, width, "error", theme.fg("error", reason))
        ],
        width
      );
  }

  const { text: label, color } = status(kind, details);
  const id = displayLine(details.job_id);
  const shownId = shortId(id, expanded);
  const log = displayLine(details.log_file);
  const body = expanded
    ? displayText(
        parseJobEnvelope(
          text,
          details.state === "inactive"
            ? { ...details, id: details.job_id }
            : { id: details.job_id, state: details.state }
        ) ?? text
      ).trim()
    : "";
  const bodyRows = new Wrapped(body ? body.split("\n") : []);

  return (width) => {
    const rows = [
      ...line(theme, width, "status", theme.fg(color, label)),
      ...line(theme, width, "job", theme.fg("muted", shownId))
    ];
    if (expanded) rows.push(...line(theme, width, "log", theme.fg("muted", log)));

    return body ? [...fit(rows, width), "", ...bodyRows.rows(width)] : fit(rows, width);
  };
}

function createJobRenderers(open: (id: string, binding: string) => void, kind: Kind): Renderers {
  return {
    renderCall(args, theme, context) {
      return clickable(card(callRows(kind, args, context.expanded, theme)), context.state, open);
    },
    renderResult(result, options, theme, context) {
      const details = jobDetailsSchema.safeParse(result.details).data;
      context.state.id = details?.job_id;
      context.state.bindingId = details?.binding_id;

      return clickable(
        card(resultRows(kind, result, details, options.expanded, context.isError, theme)),
        context.state,
        open
      );
    }
  };
}

export function createJobTool(
  current: () => Promise<Jobs>,
  open: (id: string, binding: string) => void,
  delivers: boolean
) {
  return {
    name: "job",
    label: "Job",
    exposure: "model-only",
    executionMode: "parallel",
    description: [
      "Run a shell command in the background, such as a build, a test run, a server, or a watcher. Returns at once with the job_id and the path of a log file that receives the command's output.",
      delivers
        ? "The result arrives automatically when the command exits."
        : "Jobs without hold_run stop when your final reply ends this run, so use them only for processes that you need during the run, such as a server that you test.",
      "Read the log file to check output while it runs. Stop a job with job_abort. Keep each process in the foreground of its command: a process that detaches from it is not stopped."
    ].join(" "),
    parameters: jobParameters,
    ...createJobRenderers(open, "job"),
    async execute(
      _id: string,
      raw: JobInput,
      _signal: AbortSignal | undefined,
      _onUpdate: unknown,
      ctx: ExtensionToolContext
    ) {
      const parsed = jobInputSchema.safeParse(raw);
      if (!parsed.success)
        throw new Error(
          `Invalid job parameters: ${parsed.error.issues.map((issue) => issue.message).join("; ")}`
        );
      const jobs = await current();
      const details = await jobs.start(parsed.data, ctx);
      const log = `Log file: ${details.log_file}`;
      const body =
        delivers || parsed.data.hold_run === true
          ? `${log}\n\nThe result arrives automatically when the command exits; do not sleep or poll.`
          : log;

      return {
        content: [
          { type: "text" as const, text: jobText(details, body, "Background job started") }
        ],
        details
      };
    }
  } satisfies ToolDefinition<typeof jobParameters, JobDetails, CardState>;
}

export function createJobAbortTool(
  current: () => Promise<Jobs>,
  open: (id: string, binding: string) => void
) {
  return {
    name: "job_abort",
    label: "Abort job",
    exposure: "model-only",
    executionMode: "parallel",
    description:
      "Stop an active job only when its result is no longer needed. You do not receive its result.",
    parameters: jobAbortParameters,
    ...createJobRenderers(open, "job_abort"),
    async execute(_id: string, raw: JobAbortInput) {
      const parsed = jobAbortInputSchema.safeParse(raw);
      if (!parsed.success) throw new Error("Invalid job_abort parameters");
      const jobs = await current();
      const record = await jobs.abort(parsed.data.job_id, { drop: true });
      const details = jobs.details(record);
      let body = `The job is stopped.\n\nLog file: ${record.log_file}`;
      if (record.state === "inactive" && record.outcome !== "cancelled")
        body = `The job ${record.outcome}${record.error ? ` (${record.error})` : ""} before the abort could cancel it. Its result arrives separately.`;

      return { content: [{ type: "text" as const, text: jobText(details, body) }], details };
    }
  } satisfies ToolDefinition<typeof jobAbortParameters, JobDetails, CardState>;
}
