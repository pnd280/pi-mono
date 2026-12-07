import type { AgentSessionEvent, MessageRenderer } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { displayText } from "@pi-mono/libs/tui/terminal-text";

import type { NativeSession } from "./compatibility.ts";
import { withCompactionInstructions } from "./summarize.ts";

export const compactionResultType = "pi-smart-compact.result";

export type CompactionOutcome =
  | { status: "completed" }
  | { status: "skipped"; reason: string }
  | { status: "cancelled" }
  | { status: "failed"; error: string };

type CompactionEnd = Extract<AgentSessionEvent, { type: "compaction_end" }>;

function fromEvent(event: CompactionEnd): CompactionOutcome {
  if (event.result) return { status: "completed" };
  if (event.aborted) return { status: "cancelled" };

  return {
    status: "failed",
    error: event.errorMessage?.replace(/^Auto-compaction failed: /u, "") ?? "Unknown error"
  };
}

export function describeOutcome(
  outcome: Exclude<CompactionOutcome, { status: "completed" }>
): string {
  switch (outcome.status) {
    case "skipped":
      return `Compaction skipped: ${outcome.reason} Existing context was preserved.`;
    case "cancelled":
      return "Compaction cancelled. Existing context was preserved.";
    case "failed":
      return `Compaction failed: ${outcome.error}`;
  }
}

export const renderOutcome: MessageRenderer = (message, _options, theme) =>
  typeof message.content === "string"
    ? new Text(theme.fg("warning", displayText(message.content)), 1, 0)
    : undefined;

export async function runRequestedCompaction(
  session: NativeSession,
  instructions?: string
): Promise<CompactionOutcome> {
  let outcome: CompactionOutcome | undefined;
  let skippedReason = "Pi did not start compaction.";

  if (!session.model) skippedReason = "No model selected.";
  else if (session.sessionManager.getBranch().at(-1)?.type === "compaction")
    skippedReason = "Already compacted.";

  const unsubscribe = session.subscribe((event) => {
    if (event.type === "compaction_end" && event.reason === "manual") outcome = fromEvent(event);
  });

  try {
    await withCompactionInstructions(session, instructions, "manual", () =>
      session._runAutoCompaction("manual", false)
    );

    return outcome ?? { status: "skipped", reason: skippedReason };
  } finally {
    unsubscribe();
  }
}
