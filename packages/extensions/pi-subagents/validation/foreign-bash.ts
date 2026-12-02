import { createBashToolDefinition, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function foreignBash(pi: ExtensionAPI): void {
  pi.registerTool(createBashToolDefinition(process.cwd()));
}
