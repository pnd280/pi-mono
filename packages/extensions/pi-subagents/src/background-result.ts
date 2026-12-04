import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { JOB_RESULT_MESSAGE, RESULT_MESSAGE } from "./constants.ts";
import type { JobDetails, ToolDetails } from "./details.ts";
import { jobText, taskResult } from "./result.ts";

export type ResultMessage = Parameters<ExtensionAPI["sendMessage"]>[0];

export type ResultEvent =
  | { kind: "result"; message: ResultMessage; survivesChange: boolean }
  | { kind: "changed" };

export class ResultSource {
  private listeners = new Set<(event: ResultEvent) => void>();

  constructor(private readonly holding: () => boolean) {}

  holdsRun(): boolean {
    return this.holding();
  }

  subscribe(listener: (event: ResultEvent) => void): () => void {
    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  }

  publish(event: ResultEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}

export function taskResultMessage({
  details,
  text,
  outcome
}: {
  details: ToolDetails;
  text: string;
  outcome: string;
}): ResultMessage {
  const result = taskResult({
    details,
    body: text,
    summary: `Background task ${outcome}: ${details.description}`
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
