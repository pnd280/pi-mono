import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { notice } from "@pi-mono/libs/notices";
import { joinPromptParts } from "@pi-mono/libs/prompt-parts";

import { loadModelPromptSnapshot } from "./model-prompt.ts";

const PROMPT_RANK = 100;

export default function modelPrompt(pi: ExtensionAPI): void {
  const prompt = joinPromptParts(pi, { id: "pi-model-prompt" });
  let snapshot: ReturnType<typeof loadModelPromptSnapshot> | undefined;

  pi.on("session_start", (_event, ctx) => {
    snapshot = loadModelPromptSnapshot(getAgentDir());

    for (const warning of snapshot.warnings) {
      notice(ctx, `pi-model-prompt: ${warning}`, "warning");
    }
  });

  prompt.part(PROMPT_RANK, (ctx) => {
    const model = ctx.model;
    if (!snapshot || !model) return undefined;

    return snapshot.appendTextFor(`${model.provider}/${model.id}`);
  });
}
