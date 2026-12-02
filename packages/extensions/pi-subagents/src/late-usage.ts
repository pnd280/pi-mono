import { SessionManager } from "@earendil-works/pi-coding-agent";

import { lateUsageOf } from "./background-result.ts";
import { LATE_USAGE_KIND } from "./constants.ts";

const PATCHED = Symbol.for("pi-subagents.late-usage-patch");

type Append = SessionManager["appendCustomMessageEntry"];

export function installLateUsagePatch(): void {
  const proto = SessionManager.prototype as SessionManager & { [PATCHED]?: true };
  if (proto[PATCHED]) return;
  // oxlint-disable-next-line typescript/unbound-method
  const append = proto.appendCustomMessageEntry;
  proto[PATCHED] = true;

  proto.appendCustomMessageEntry = function <T>(
    this: SessionManager,
    customType: string,
    content: Parameters<Append>[1],
    display: boolean,
    details?: T
  ): string {
    const id = append.call(this, customType, content, display, details);
    const late = lateUsageOf({ customType, details });
    if (late) this.appendUsage(LATE_USAGE_KIND, late.provider, late.model, late.usage);

    return id;
  };
}
