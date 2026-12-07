type TaskState = "queued" | "running" | "completed" | "failed" | "cancelled";

type TaskEnvelope = {
  id?: string | undefined;
  state: TaskState;
  summary?: string | undefined;
  body: string;
};

type JobOutcome = "completed" | "failed" | "cancelled";

type JobAttributes = { id: string } & (
  | { state: "active"; outcome?: undefined; exit_code?: undefined }
  | { state: "inactive"; outcome: JobOutcome; exit_code?: number | null | undefined }
);

type JobEnvelope = JobAttributes & {
  summary?: string | undefined;
  body: string;
};

type Frame = { head: string; open: string; close: string };

export function escapeAttribute(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function frame(
  name: "task" | "job",
  attributes: readonly (readonly [string, string | number | null | undefined])[],
  error: boolean
): Frame {
  const tag = `${name}_${error ? "error" : "result"}`;
  const written = attributes
    .flatMap(([key, value]) =>
      value === undefined || value === null ? [] : [` ${key}="${escapeAttribute(String(value))}"`]
    )
    .join("");

  return {
    head: `<${name}${written}>\n`,
    open: `<${tag}>\n`,
    close: `\n</${tag}>\n</${name}>`
  };
}

function taskFrame(id: string | undefined, state: TaskState): Frame {
  return frame(
    "task",
    [
      ["id", id],
      ["state", state]
    ],
    state === "failed" || state === "cancelled"
  );
}

function jobFrame({ id, state, outcome, exit_code }: JobAttributes): Frame {
  return frame(
    "job",
    [
      ["id", id],
      ["state", state],
      ["outcome", outcome],
      ["exit_code", exit_code]
    ],
    outcome === "failed" || outcome === "cancelled"
  );
}

function format({ head, open, close }: Frame, summary: string | undefined, body: string): string {
  return `${head}${summary ? `<summary>${escapeAttribute(summary)}</summary>\n` : ""}${open}${body}${close}`;
}

function parse(text: string, { head, open, close }: Frame): string | undefined {
  if (!text.startsWith(head)) return undefined;

  let start = head.length;

  if (text.startsWith("<summary>", start)) {
    const end = text.indexOf("</summary>\n", start);
    if (end < 0 || text.slice(start, end).includes("<", "<summary>".length)) return undefined;
    start = end + "</summary>\n".length;
  }

  if (!text.startsWith(open, start)) return undefined;
  start += open.length;
  const end = text.length - close.length;

  return end >= start && text.endsWith(close) ? text.slice(start, end) : undefined;
}

export function formatTaskEnvelope({ id, state, summary, body }: TaskEnvelope): string {
  return format(taskFrame(id, state), summary, body);
}

export function parseTaskEnvelope(
  text: string,
  expected: Pick<TaskEnvelope, "id" | "state">
): string | undefined {
  return parse(text, taskFrame(expected.id, expected.state));
}

export function formatJobEnvelope({ summary, body, ...attributes }: JobEnvelope): string {
  return format(jobFrame(attributes), summary, body);
}

export function parseJobEnvelope(text: string, expected: JobAttributes): string | undefined {
  return parse(text, jobFrame(expected));
}
