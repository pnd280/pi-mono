import { CustomEditor, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { joinInputChain } from "@pi-mono/libs/input-chain";
import { notice } from "@pi-mono/libs/notices";
import { loadScopedSettings } from "@pi-mono/libs/settings-file";
import { z } from "zod";

import { createSkillAutocompleteProvider } from "./autocomplete.ts";
import { completeInlineSlash } from "./editor.ts";
import {
  defaultSkillReferenceFormat,
  expandSkillReferences,
  skillReferenceCatalog,
  skillReferenceFormatSchema
} from "./skill-reference.ts";
import { removeT3SkillSuffix } from "./t3-suffix.ts";

const settingsSchema = z.strictObject({
  expansionFormat: skillReferenceFormatSchema.optional()
});

export default function skills(pi: ExtensionAPI): void {
  const input = joinInputChain(pi, { id: "pi-skills" });
  const getCommands = () => pi.getCommands();
  const t3Chips = Boolean(process.env["T3_PI_MCP_EXTENSION_PATH"]);
  let format = defaultSkillReferenceFormat;

  input.transform(0, async (event) => {
    const commands = getCommands();
    const prompt = t3Chips ? await removeT3SkillSuffix(event.text, commands) : event.text;
    const text = expandSkillReferences(prompt, {
      catalog: skillReferenceCatalog(commands),
      format,
      resolve: (token) => (t3Chips && token.startsWith("$") ? `/skill:${token.slice(1)}` : token)
    });

    return text === event.text ? undefined : { action: "transform", text };
  });

  pi.on("session_start", (_event, ctx) => {
    const { global, project, warnings } = loadScopedSettings("ext.pi-skills", settingsSchema, {
      cwd: ctx.cwd,
      projectTrusted: ctx.isProjectTrusted()
    });
    for (const warning of warnings) notice(ctx, `pi-skills: ${warning}`, "warning");
    format =
      project?.value.expansionFormat ??
      global?.value.expansionFormat ??
      defaultSkillReferenceFormat;
    if (ctx.mode !== "tui") return;

    ctx.ui.addAutocompleteProvider((current) =>
      createSkillAutocompleteProvider(current, getCommands)
    );

    const previous = ctx.ui.getEditorComponent();
    let warned = false;
    ctx.ui.setEditorComponent((tui, theme, keybindings) => {
      const editor =
        previous?.(tui, theme, keybindings) ??
        new CustomEditor(tui, theme, keybindings, { embedWorkingStatus: true });

      if (!completeInlineSlash(editor) && !warned) {
        warned = true;
        ctx.ui.notify(
          "pi-skills: typing / mid-prompt doesn't open skill completion with this Pi version or another extension's editor.",
          "warning"
        );
      }

      return editor;
    });
  });
}
