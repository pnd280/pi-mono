import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function cancelChange(pi: ExtensionAPI): void {
  pi.on("session_before_tree", () => ({ cancel: true }));
  pi.on("session_before_fork", () => ({ cancel: true }));
}
