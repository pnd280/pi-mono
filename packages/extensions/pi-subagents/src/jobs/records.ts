import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { z } from "zod";

import { JOB_END_ENTRY, JOB_ENTRY } from "../constants.ts";
import { jobEntrySchema, jobOutcomeSchema, type JobRecord } from "../contract.ts";
import { withinRecordLimit } from "../history/record-limit.ts";

const jobEndEntrySchema = z.object({
  job_id: jobEntrySchema.shape.job_id,
  outcome: jobOutcomeSchema,
  exit_code: z.number().nullable(),
  error: z.string().optional(),
  ended_at: z.number()
});

export type JobEntry = z.infer<typeof jobEntrySchema>;

export type JobEndEntry = z.infer<typeof jobEndEntrySchema>;

export function stoppedJob(entry: JobEntry): JobRecord & { state: "inactive" } {
  return { ...entry, state: "inactive", outcome: "cancelled", exit_code: null, ended_at: null };
}

function jobStart(entry: SessionEntry): JobEntry | undefined {
  if (entry.type !== "custom" || entry.customType !== JOB_ENTRY || !withinRecordLimit(entry.data))
    return undefined;

  return jobEntrySchema.safeParse(entry.data).data;
}

export function hasJobStart(entries: readonly SessionEntry[], jobId: string): boolean {
  return entries.some((entry) => jobStart(entry)?.job_id === jobId);
}

export function jobHistory(entries: readonly SessionEntry[]): Map<string, JobRecord> {
  const jobs = new Map<string, JobRecord & { state: "inactive" }>();

  for (const entry of entries) {
    if (entry.type !== "custom") continue;
    const job = jobStart(entry);

    if (job) jobs.set(job.job_id, stoppedJob(job));
    else if (entry.customType === JOB_END_ENTRY && withinRecordLimit(entry.data)) {
      const end = jobEndEntrySchema.safeParse(entry.data).data;
      const job = end && jobs.get(end.job_id);
      if (job)
        jobs.set(end.job_id, {
          ...job,
          outcome: end.outcome,
          exit_code: end.exit_code,
          ended_at: end.ended_at,
          ...(end.error ? { error: end.error } : {})
        });
    }
  }

  return jobs;
}
