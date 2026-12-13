import { createReadToolDefinition, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { createSelectiveReadTool } from "./tool.ts";

export default function piSelectiveRead(
  pi: Pick<ExtensionAPI, "getSettings" | "registerTool">
): void {
  const read = (autoResizeImages = true) =>
    createReadToolDefinition(process.cwd(), { autoResizeImages });

  pi.registerTool(createSelectiveReadTool(read(), () => read(pi.getSettings().images?.autoResize)));
}
