import { report, uiNotify } from "../coordination/index.ts";
import { displayText } from "../tui/terminal-text/index.ts";

export function notice(
  ctx: Parameters<typeof uiNotify>[0],
  message: string,
  type: "warning" | "error"
): void {
  report(uiNotify(ctx), displayText(message), type);
}
