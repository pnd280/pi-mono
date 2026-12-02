import { existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { processDepth } from "../src/child/depth.ts";

export default function holdStart(pi: ExtensionAPI): void {
  if (processDepth === 0) return;
  pi.on("session_start", async (_event, ctx) => {
    while (existsSync(join(ctx.cwd, "start-hold"))) await setTimeout(25);
  });
}
