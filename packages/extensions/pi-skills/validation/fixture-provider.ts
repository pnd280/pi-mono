import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function fixtureProvider(pi: ExtensionAPI): void {
  pi.registerCommand("fixture", {
    description: "Fixture command",
    handler: async () => {}
  });

  pi.on("session_start", (_event, ctx) => {
    const item = { value: "#fixture", label: "#fixture" };
    ctx.ui.addAutocompleteProvider((current) => ({
      triggerCharacters: ["#"],
      getSuggestions: async (lines, line, col, options) => {
        const prefix = lines[line]?.slice(0, col).match(/(?:^|\s)(#[^\s]*)$/u)?.[1];

        return prefix
          ? { prefix, items: [item] }
          : current.getSuggestions(lines, line, col, options);
      },
      applyCompletion: (lines, line, col, selected, prefix) =>
        current.applyCompletion(lines, line, col, selected, prefix),
      shouldTriggerFileCompletion: (lines, line, col) =>
        current.shouldTriggerFileCompletion?.(lines, line, col) ?? true
    }));
  });
}
