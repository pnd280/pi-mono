import { CustomEditor, keyText, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isKeyRepeat, type EditorComponent } from "@earendil-works/pi-tui";
import { TimedConfirmation } from "@pi-mono/libs/timed-confirmation";
import { overrideWorkingMessage } from "@pi-mono/libs/working-message";

const interrupt = "app.interrupt";
const confirmationMs = 1500;

function guardEditor(editor: EditorComponent, holdInterrupt: (repeat: boolean) => boolean): void {
  if ("embedWorkingStatus" in editor)
    Object.assign(editor, { embedWorkingStatus: false } satisfies Partial<CustomEditor>);

  const handleInput = editor.handleInput.bind(editor);
  const guarded: EditorComponent & Partial<Pick<CustomEditor, "onEscape">> = editor;

  guarded.handleInput = (data) => {
    const onEscape = guarded.onEscape;

    if (onEscape)
      guarded.onEscape = () => {
        if (!holdInterrupt(isKeyRepeat(data))) onEscape();
      };

    try {
      handleInput(data);
    } finally {
      if (onEscape) guarded.onEscape = onEscape;
    }
  };
}

export default function abortGuard(pi: ExtensionAPI): void {
  const hint = overrideWorkingMessage(pi);
  let confirmation: TimedConfirmation<typeof interrupt> | undefined;

  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;

    const clearHint = () => hint.setText();
    const pending = new TimedConfirmation<typeof interrupt>({
      durationMs: confirmationMs,
      expired: clearHint
    });
    confirmation = pending;

    const holdInterrupt = (repeat: boolean) => {
      if (ctx.isIdle()) return false;
      if (repeat) return true;

      if (pending.confirm(interrupt)) {
        clearHint();

        return false;
      }

      hint.setText(ctx.ui.theme.fg("warning", `${keyText(interrupt)} again to interrupt`));

      return true;
    };

    const previous = ctx.ui.getEditorComponent();
    ctx.ui.setEditorComponent((tui, theme, keybindings) => {
      const editor =
        previous?.(tui, theme, keybindings) ?? new CustomEditor(tui, theme, keybindings);
      guardEditor(editor, holdInterrupt);

      return editor;
    });
  });

  const clearConfirmation = () => {
    if (!confirmation?.armed) return;
    confirmation.cancel();
    hint.setText();
  };

  pi.on("agent_start", clearConfirmation);
  pi.on("session_before_compact", clearConfirmation);
  pi.on("session_before_tree", clearConfirmation);
  pi.on("agent_settled", clearConfirmation);
  pi.on("session_compact", clearConfirmation);
  pi.on("session_compact_failed", clearConfirmation);
  pi.on("session_tree", clearConfirmation);

  pi.on("session_shutdown", () => {
    confirmation?.dispose();
    confirmation = undefined;
  });
}
