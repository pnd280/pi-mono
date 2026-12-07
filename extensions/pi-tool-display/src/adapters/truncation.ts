import type { DisplayNotice } from "../contracts.ts";

export function truncationNotices(subject: string, path: string): DisplayNotice[] {
  return [
    { kind: "warning", text: `${subject} output truncated; expand to inspect retained output.` },
    { kind: "reference", label: "Saved output", value: path }
  ];
}
