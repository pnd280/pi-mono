import { joinPromptParts, type PromptPartsAPI } from "@pi-mono/libs/prompt-parts";

const RANK = 300;

const RESULT_INSTRUCTIONS = [
  "You run as a subagent task. Your supervisor, another agent, receives only your final reply. It does not see your tool calls or intermediate messages.",
  "Make the final reply complete on its own: lead with the outcome, give evidence as file paths with line numbers or as the commands that you ran and their results, and state what you did not verify or finish."
].join("\n");

export function joinChildPrompt(pi: PromptPartsAPI): void {
  joinPromptParts(pi, { id: "pi-subagents" }).part(RANK, () => RESULT_INSTRUCTIONS);
}
