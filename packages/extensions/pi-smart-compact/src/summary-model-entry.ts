import type { CustomEntry, EntryRenderOptions, Theme } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { compactDisplayText } from "@pi-mono/libs/tui/terminal-text";
import { z } from "zod";

import { thinkingLevelSchema } from "./config.ts";

export const summaryModelEntryType = "pi-smart-compact.model";

const summaryModelSchema = z.object({
  model: z.string().min(1),
  thinkingLevel: thinkingLevelSchema,
  trigger: z.enum(["tool", "manual", "threshold", "overflow"])
});

export type SummaryModelEntry = z.output<typeof summaryModelSchema>;

export function renderSummaryModel(
  entry: CustomEntry,
  _options: EntryRenderOptions,
  theme: Pick<Theme, "fg">
) {
  const parsed = summaryModelSchema.safeParse(entry.data);
  if (!parsed.success) return;

  return new Text(
    theme.fg(
      "dim",
      `Compacted with ${compactDisplayText(parsed.data.model)}:${parsed.data.thinkingLevel} (${parsed.data.trigger})`
    ),
    1,
    0
  );
}
