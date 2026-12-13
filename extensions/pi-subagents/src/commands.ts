import { DEFAULT_MAX_BYTES, type ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { displayText } from "@pi-mono/libs/tui/terminal-text";
import { errorMessage } from "@pi-mono/utils/errors";
import { z } from "zod";

import type { JobRecord } from "./contract.ts";
import type { RunReader } from "./history/reader.ts";
import { readLogTail } from "./jobs/log.ts";
import type { Jobs } from "./jobs/registry.ts";
import { boundedText } from "./result.ts";
import { showTask, type ShowOptions } from "./show.ts";
import type { Tasks } from "./tasks/registry.ts";

const USAGE =
  "Usage: /subagents list [--offset <n>] [--limit <n>] | jobs [--offset <n>] [--limit <n>] | show <task_id> [--since <cursor>] [--limit <n>] | show <task_id> --last | show <job_id> | abort <task_id|job_id> | background [task_id]";

const SHOW_USAGE = "Usage: /subagents show <task_id> [--since <cursor>] [--limit <n>] | --last";

const LIST_DEFAULT_LIMIT = 20;

const LIST_MAX_LIMIT = 100;

const limitSchema = z.coerce.number().int().min(1).max(LIST_MAX_LIMIT);

const pageSchema = z.object({ offset: z.coerce.number().int().nonnegative(), limit: limitSchema });

function parseFlags<Flag extends string>(
  tokens: string[],
  flags: readonly Flag[],
  usage: string
): Partial<Record<Flag, string>> {
  const result: Partial<Record<Flag, string>> = {};

  for (let index = 0; index < tokens.length; index += 2) {
    const flag = flags.find((name) => name === tokens[index]);
    const value = tokens[index + 1];
    if (flag === undefined || value === undefined || Object.hasOwn(result, flag))
      throw new Error(usage);
    result[flag] = value;
  }

  return result;
}

function showOptions(tokens: string[]): ShowOptions {
  if (tokens.length === 1 && tokens[0] === "--last") return { last: true };
  const flags = parseFlags(tokens, ["--since", "--limit"], SHOW_USAGE);
  const limit = limitSchema.safeParse(flags["--limit"] ?? LIST_DEFAULT_LIMIT);
  if (!limit.success) throw new Error(`limit must be 1 to ${LIST_MAX_LIMIT}`);

  return { last: false, since: flags["--since"], limit: limit.data };
}

function listPage(key: "tasks" | "jobs", records: readonly unknown[], tokens: string[]): unknown {
  const flags = parseFlags(
    tokens,
    ["--offset", "--limit"],
    `Usage: /subagents ${key === "tasks" ? "list" : "jobs"} [--offset <n>] [--limit <n>]`
  );
  const parsed = pageSchema.safeParse({
    offset: flags["--offset"] ?? 0,
    limit: flags["--limit"] ?? LIST_DEFAULT_LIMIT
  });
  if (!parsed.success)
    throw new Error(
      `offset must be a non-negative safe integer; limit must be 1 to ${LIST_MAX_LIMIT}`
    );
  const { offset, limit } = parsed.data;
  const items: unknown[] = [];
  const page = { [key]: items, total: records.length, offset, next_offset: null as number | null };
  const fits = () => Buffer.byteLength(JSON.stringify(page)) <= DEFAULT_MAX_BYTES;

  for (const record of records.slice(offset, offset + limit)) {
    items.push(record);
    const next = offset + items.length;
    page.next_offset = next < records.length ? next : null;
    if (fits()) continue;
    items.pop();

    if (items.length > 0) {
      page.next_offset = offset + items.length;
      break;
    }

    for (let maxBytes = DEFAULT_MAX_BYTES; ; maxBytes = Math.floor(maxBytes / 2)) {
      items[0] = shortened(record, maxBytes);
      if (fits()) break;
      if (maxBytes === 0)
        throw new Error(`${key === "tasks" ? "Task" : "Job"} item exceeds the list output budget`);
    }
  }

  return page;
}

function shortened(record: unknown, maxBytes: number): unknown {
  return JSON.parse(
    JSON.stringify(record, (_key, value: unknown) =>
      typeof value === "string" ? boundedText(value, maxBytes) : value
    )
  );
}

const jobState = (job: JobRecord) => ({
  job_id: job.job_id,
  state: job.state,
  outcome: job.state === "inactive" ? job.outcome : null,
  exit_code: job.exit_code
});

const jobItem = (job: JobRecord) => ({
  ...jobState(job),
  description: job.description,
  command: job.command,
  started_at: job.started_at,
  ended_at: job.ended_at,
  log_file: job.log_file
});

async function showJob(job: JobRecord): Promise<unknown> {
  const result = (text: string | null) => ({ ...jobState(job), log_file: job.log_file, text });
  let maxBytes = DEFAULT_MAX_BYTES;
  let text: string | null;

  for (;;) {
    try {
      text = await readLogTail(job.log_file, { maxBytes });
    } catch {
      text = null;
    }

    if (Buffer.byteLength(JSON.stringify(result(text))) <= DEFAULT_MAX_BYTES || maxBytes < 1024)
      return result(text);
    maxBytes = Math.floor(maxBytes / 2);
  }
}

async function jobCommand(jobs: Jobs, command: string, tokens: string[]): Promise<unknown> {
  if (command === "jobs") return listPage("jobs", jobs.list().map(jobItem), tokens);
  const job =
    tokens.length === 1 ? jobs.list().find((item) => item.job_id === tokens[0]) : undefined;
  if (!job) return undefined;
  if (command === "show") return showJob(job);
  if (command !== "abort") return undefined;

  return jobState(await jobs.abort(job.job_id));
}

async function taskCommand(
  tasks: Tasks,
  reader: RunReader,
  command: string,
  tokens: string[]
): Promise<unknown> {
  if (command === "list" || command === "show") await tasks.tree.refresh();
  if (command === "list") return listPage("tasks", tasks.tree.list(), tokens);
  if (command === "show" && tokens[0])
    return showTask(reader, tokens[0], showOptions(tokens.slice(1)));

  if (command === "abort" && tokens.length === 1 && tokens[0]) {
    const { record } = await tasks.abort(tokens[0]);

    return { task_id: record.task_id, state: record.state, outcome: record.outcome };
  }

  if (command === "background" && tokens.length <= 1)
    return { tasks: await tasks.background(tokens[0]) };
  throw new Error(USAGE);
}

export async function runCommand(
  args: string,
  session: { tasks: Tasks; jobs: Jobs; reader: RunReader } | undefined,
  ui: Pick<ExtensionUIContext, "notify">
): Promise<void> {
  try {
    if (!session) throw new Error("Subagent session has not started");
    const { tasks, jobs, reader } = session;
    const [command = "list", ...tokens] = args.trim() ? args.trim().split(/\s+/) : [];
    const result =
      (await jobCommand(jobs, command, tokens)) ??
      (await taskCommand(tasks, reader, command, tokens));
    const json = displayText(JSON.stringify(result));
    if (Buffer.byteLength(json) > DEFAULT_MAX_BYTES)
      throw new Error("Command result exceeds the output budget");
    ui.notify(json, "info");
  } catch (error) {
    ui.notify(displayText(JSON.stringify({ error: errorMessage(error) })), "error");
  }
}
