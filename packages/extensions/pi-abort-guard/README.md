# pi-abort-guard

A stray **Escape** stops a running Pi agent. pi-abort-guard shows a hint, by default above the editor, on the first press and stops the agent only on the second, for whichever keys are bound to Pi's interrupt action:

```text
escape again to interrupt
```

## Controls

| Control                                                        | Effect                                                                                                                                                        |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Escape**, or any key bound to `app.interrupt`, in the editor | While Pi works on an agent run, a retry, a compaction, or a branch summary, the first press does not interrupt. A second press within 1.5 seconds interrupts. |
| **Up** after `/reload` or a session switch                     | Recalls prompts sent since the editor was replaced.                                                                                                           |

## Usage

- For up to 1.5 seconds after the first press, the hint shows on its own line, by default above the editor, next to Pi's status line, which keeps its own text. The hint uses the theme's warning colour, which is yellow in Pi's built-in themes.
- The hint is the widget `widget:pi-abort-guard`. A [pi-editor-widgets](../pi-editor-widgets/README.md) layout can move it to another region, hide it, or clip its row when the terminal is short. The first press is still held back when the hint is not visible, so a single press appears to do nothing, and a second press within 1.5 seconds interrupts.
- After the hint clears, the next press counts as a first press again.
- Finishing a run, ending a compaction, or completing tree navigation clears the confirmation.
- When Pi is idle, **Escape** works as usual. This includes the double press in an empty editor that opens `/tree` or `/fork` (the `doubleEscapeAction` [setting](https://pi.dev/docs/latest/settings)) and stopping a `!` shell command.
- **Escape** closes dialogs, selectors, and the autocomplete list on the first press.
- The extension protects whichever keys are bound to `app.interrupt`, so a remapped [keybinding](https://pi.dev/docs/latest/keybindings) gets the same protection. Extension shortcuts and image-paste bindings keep Pi's normal priority over interrupts.
- Only the interactive terminal is affected. RPC, JSON, and print modes are unchanged.

## Side effects

The extension holds back the first press by wrapping the input handling of Pi's editor, or of the editor that another extension set. Pi builds a new editor at each session start, so **Up** recalls only prompts sent since then; the saved session keeps its messages. Extensions that also wrap the earlier editor, such as [pi-profiles](../pi-profiles/README.md), keep the protection in either load order. Other editors limit it:

- If another extension replaces the editor and discards the earlier one, the protection stops without a warning.
- An editor that is not built on Pi's `CustomEditor` gets no interrupt handler from Pi. **Escape** does what that editor does with it, and the extension cannot hold it back.
- An editor that handles **Escape** itself, without calling Pi's interrupt handler, is not protected.

## Docs

| When you…                   | Read                                         |
| --------------------------- | -------------------------------------------- |
| Decide where a test belongs | [Testing](docs/testing.md)                   |
| Upgrade Pi                  | [Pi compatibility](docs/pi-compatibility.md) |
