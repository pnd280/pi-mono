import type { ToolDefinition } from "@earendil-works/pi-coding-agent";

/** The sentence that the tool's description ends with while `codemode` is declared. */
const codemodeNotice = "Call this tool directly. It is not available inside codemode.";

/**
 * Returns a `prepareLoadout` hook for the tool `name` that adds {@link codemodeNotice} to `description`, the tool's model-facing description, while a tool named `codemode` is declared to the model.
 */
export function codemodeNoticeHook(
  name: string,
  description: string
): NonNullable<ToolDefinition["prepareLoadout"]> {
  const noticed = `${description}\n\n${codemodeNotice}`;

  return (loadout) =>
    loadout.declared.some((tool) => tool.name === "codemode")
      ? { descriptions: { [name]: noticed } }
      : undefined;
}
