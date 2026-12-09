import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const denied = ["subagent", "subagent_abort", "job", "job_abort"];

export default function denyTools(pi: ExtensionAPI): void {
  pi.on("session_start", () => {
    pi.setActiveTools(pi.getActiveTools().filter((name) => !denied.includes(name)));
  });
}
