import type { DisplayNotice } from "../contracts.ts";

/**
 * Compact-card notices for output that its producer truncated and saved. Expanded cards omit them, because the retained text carries the producer's own warning and reference.
 */
export function truncationNotices(subject: string, path: string): DisplayNotice[] {
  return [
    { kind: "warning", text: `${subject} output truncated; expand to inspect retained output.` },
    { kind: "reference", label: "Saved output", value: path }
  ];
}
