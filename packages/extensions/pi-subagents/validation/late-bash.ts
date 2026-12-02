import { createBashToolDefinition, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function lateBash(pi: ExtensionAPI): void {
  pi.on("session_start", () => {
    pi.registerTool(createBashToolDefinition(process.cwd()));
  });
}
