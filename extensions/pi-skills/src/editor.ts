import type { Editor, EditorComponent } from "@earendil-works/pi-tui";
import { inspectedSource } from "@pi-mono/libs/owned-hooks";

const inlineMethods = [
  "getLines",
  "getCursor",
  "isShowingAutocomplete"
] as const satisfies readonly (keyof Editor)[];

type InlineEditor = EditorComponent & Pick<Editor, (typeof inlineMethods)[number]>;

export const fingerprints = [
  {
    tryTriggerAutocomplete: "945b59f464acf64fb5c0ac7e5f0181dcc90f2a1f9fb37c8e5b203d9c12b94bc3",
    requestAutocomplete: "eb7df90caef7fde0452db61b270d6561458fca9702ca7b529fc1af8208760667"
  },
  {
    tryTriggerAutocomplete: "30b8e3ccbe18504a4eee3cd61baaee57778fe8641d8b0fe27675778b6b047590",
    requestAutocomplete: "e5d848942efd1d08d762bc61ad21b22ddd63b160906667e82adb6db8d1eb4b50"
  }
];

function isInlineEditor(editor: EditorComponent): editor is InlineEditor {
  return inlineMethods.every((name) => typeof Reflect.get(editor, name) === "function");
}

export function completeInlineSlash(editor: EditorComponent): boolean {
  const reviewed = fingerprints.some((expected) =>
    Object.entries(expected).every(([name, hash]) =>
      inspectedSource(Reflect.get(editor, name), new Set([hash]))
    )
  );
  const trigger: unknown = Reflect.get(editor, "tryTriggerAutocomplete");

  if (!reviewed || typeof trigger !== "function" || !isInlineEditor(editor)) return false;

  const handleInput = editor.handleInput.bind(editor);

  editor.handleInput = (data) => {
    const showing = editor.isShowingAutocomplete();
    const before = editor.getCursor();
    const line = editor.getLines()[before.line] ?? "";

    handleInput(data);

    if (showing) return;

    const current = editor.getLines();
    const after = editor.getCursor();

    if (
      after.line !== before.line ||
      after.col !== before.col + 1 ||
      current[after.line] !== `${line.slice(0, before.col)}/${line.slice(before.col)}`
    )
      return;

    const beforeCursor = (current[after.line] ?? "").slice(0, after.col);

    if (/(?:^|\s)\/$/u.test(beforeCursor) && !(after.line === 0 && beforeCursor.trim() === "/"))
      Reflect.apply(trigger, editor, []);
  };

  return true;
}
