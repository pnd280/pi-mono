import type { BorrowedToolResult, McpFacts } from "../contracts.ts";

/** Ordered text and media labels of published content; Pi keeps the image bytes. */
export function mcpContent(content: BorrowedToolResult["content"]): McpFacts["content"] {
  return content.map((block) =>
    block.type === "text"
      ? { type: "text", text: block.text }
      : { type: "media", mimeType: block.mimeType }
  );
}
