import {
  CustomEditor,
  type ExtensionAPI,
  type SlashCommandInfo
} from "@earendil-works/pi-coding-agent";
import { joinInputChain } from "@pi-mono/libs/input-chain";
import { loadSkillReferenceFormat } from "@pi-mono/libs/skill-reference-settings";
import {
  defaultSkillReferenceFormat,
  expandSkillReferences,
  skillReferenceCatalog
} from "@pi-mono/utils/skill-reference";

import { createSkillAutocompleteProvider } from "./autocomplete.ts";
import { completeInlineSlash } from "./editor.ts";

const INPUT_RANK = 100;

function expandSkillInput(text: string, commands: SlashCommandInfo[], format: string): string {
  if (!text.includes("/skill:") && !text.startsWith("/")) return text;

  return expandSkillReferences(text, {
    catalog: skillReferenceCatalog(commands),
    format,
    resolve: (token) => token
  });
}

export default function skills(pi: ExtensionAPI): void {
  const input = joinInputChain(pi, { id: "pi-skills" });
  const getCommands = () => pi.getCommands();
  let format = defaultSkillReferenceFormat;

  input.transform(INPUT_RANK, (event) => {
    const text = expandSkillInput(event.text, getCommands(), format);

    return text === event.text ? undefined : { action: "transform", text };
  });

  pi.on("session_start", (_event, ctx) => {
    format = loadSkillReferenceFormat("ext.pi-skills", {
      cwd: ctx.cwd,
      projectTrusted: ctx.isProjectTrusted()
    });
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
