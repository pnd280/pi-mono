import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const unsupportedKeywords = [
  "$ref",
  "$dynamicRef",
  "oneOf",
  "if",
  "dependencies",
  "dependentRequired",
  "dependentSchemas",
  "not",
  "const",
  "enum",
  "minProperties"
] as const;

type ArgumentSchema = {
  required?: string[];
  allOf?: ArgumentSchema[];
  anyOf?: ArgumentSchema[];
} & Partial<Record<(typeof unsupportedKeywords)[number], unknown>>;

function requiredNames(schema: ArgumentSchema): string[] | undefined {
  if (unsupportedKeywords.some((keyword) => schema[keyword] !== undefined)) return undefined;

  const names = [...(schema.required ?? [])];

  for (const branch of [...(schema.allOf ?? []), ...(schema.anyOf ?? [])]) {
    const required = requiredNames(branch);
    if (!required) return undefined;
    names.push(...required);
  }

  return names;
}

export default function nullArgs(pi: ExtensionAPI): void {
  pi.on("message_end", ({ message }) => {
    if (message.role !== "assistant") return;
    const hasNullText = message.content.some(
      (block) => block.type === "toolCall" && Object.values(block.arguments).includes("null")
    );
    if (!hasNullText) return;

    const required = new Map(
      pi.getAllTools().map((tool) => [tool.name, requiredNames(tool.parameters)])
    );
    const content = message.content.map((block) => {
      const names = block.type === "toolCall" ? required.get(block.name) : undefined;
      if (block.type !== "toolCall" || !names) return block;

      const args = Object.entries(block.arguments).filter(
        ([name, value]) => value !== "null" || names.includes(name)
      );
      if (args.length === Object.keys(block.arguments).length) return block;

      return { ...block, arguments: Object.fromEntries(args) };
    });

    if (content.every((block, index) => block === message.content[index])) return;

    return { message: { ...message, content } };
  });
}
