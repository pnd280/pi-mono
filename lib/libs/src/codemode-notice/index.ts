import type { ToolDefinition } from "@earendil-works/pi-coding-agent";

const codemodeNotice = "Call this tool directly. It is not available inside codemode.";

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
