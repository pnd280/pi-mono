# pi-todo

In multi-step work, the model's plan and progress scroll past in the transcript. pi-todo keeps them in a todo list that shows in a widget above the editor, which you can collapse in fullscreen mode, and `/todos` opens a read-only browser. You can also set where the active todo appears in the working message. Todos are saved in the session, so they follow branches and survive compaction.

During a four-step fix, the widget shows:

```text
• Todos (1/4 completed)
├─ ✓ Read the failing test
├─ • Fix the date parser (testing time zones)
├─ ◦ Add a regression test
└─ ◦ Update the changelog
```

## Controls

| Control                                             | Effect                                                                                                                                    |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `/todos`                                            | Open a read-only snapshot of the list in the browser.                                                                                     |
| `/todos collapse`, `/todos expand`, `/todos toggle` | Collapse, expand, or toggle the widget for the current session, in fullscreen mode only. In regular mode, these commands report an error. |
| **Tab** after `/todos `                             | Complete the `/todos` arguments instead of file paths.                                                                                    |
| Click the widget                                    | Toggle the widget, in fullscreen mode.                                                                                                    |
| `todo` model tool                                   | Create, update, list, get, delete, and clear todos. Only the model calls it, and only directly, never through another tool.               |
| `/working-message`                                  | Change where the active todo appears among other working-message items, and save the order.                                               |

## Usage

The extension is active only in interactive terminal sessions, in regular or fullscreen mode. It is never active in print, JSON, or RPC modes, or for informational CLI calls.

The model manages todos through the `todo` tool, and you follow along in the widget and the browser. pi-todo draws no tool cards; [pi-tool-display](../pi-tool-display/README.md) draws them.

### The widget

The expanded widget uses at most 12 lines. When todos don't fit, it keeps unfinished todos with their parents and counts the hidden ones; open `/todos` for the full list.

In regular mode, the widget is always expanded. In fullscreen mode, your collapse preference applies again when you switch back from regular mode. While the widget is collapsed, the working message shows the first in-progress todo, with a count of any others in progress. `/working-message` lists it as "Activity" (saved as `pi-todo.activity`). Use the keys it shows to choose the global or trusted project scope, reorder items, and save; a trusted project's saved order replaces the global one. Items that no saved order lists follow in ID order, so by default the activity comes after other extensions' items. Extensions that set the working message directly can overwrite it.

### The `/todos` browser

The browser shows the list as it was when you opened it; reopen it to see later changes. Move with **Up**, **Down**, **PageUp**, and **PageDown**, press **Enter** for details, and press **Escape** to go back or close. The keys follow Pi's `tui.select.*` bindings.

- **Ctrl+C** never closes the browser, and the browser opens only if `tui.select.cancel` has a usable key other than **Ctrl+C**. A modified **Escape** binding is not usable.
- In fullscreen mode, the browser is part of the screen, not an overlay. While it has focus, it takes all of Pi's transcript scrolling and prompt-jump keys, including ones it doesn't use, so the transcript moves only after you close it. Pi's transcript search key, and keys that another extension intercepts, never reach the browser.

### Todo rules

- New todos start as `pending`. A completed todo can't go back to `pending` or `in_progress`, and a deleted todo can't change status.
- Todos can be nested. Moving a todo to the top level moves its children with it, and a todo with children that are not deleted can't be deleted.
- A todo can be _blocked by_ others. Blockers record dependencies only: they don't restrict status changes, and cycles aren't allowed. A parent's status and blockers don't affect its children.
- A deleted todo stays as a hidden marker until `clear`, which removes everything and resets IDs.
- On session start, reload, branch changes, and compaction, the list is rebuilt from the latest valid `todo` result on the current branch. Results that failed, have an unknown format, or exceed the limits below are skipped.

### Limits

The tool refuses a call that would exceed a limit and leaves the todos unchanged.

| Limit                 | Value                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------- |
| Todos                 | 1,000, including deleted todos until `clear`                                          |
| Nesting depth         | 8 levels, counting the top level                                                      |
| Subject               | 200 code units                                                                        |
| Description           | 4,000 code units                                                                      |
| Activity label, owner | 200 code units each                                                                   |
| Blocking todos        | 100 IDs in each of `blockedBy`, `addBlockedBy`, and `removeBlockedBy`, and 100 stored |
| Metadata              | 16 KiB of JSON and 8 levels of nesting, also after an update merges it                |
| Saved todo state      | 512 KiB of JSON                                                                       |

A `list` result shows at most 200 lines and 32,768 characters, and `get` shortens metadata to 4,000 characters; the saved snapshot keeps the full values.

## Configuration

Put the `ext.pi-todo` and `workingMessage` keys in Pi's global `~/.pi/agent/settings.json` (or `$PI_CODING_AGENT_DIR/settings.json`), or in `.pi/settings.json` in the current directory of a [trusted](https://pi.dev/docs/latest/security#understand-project-trust) project. A trusted project's value overrides the global one. Settings load on session start, so run `/reload` after you edit them.

This example shows every field. Remove the comments before you copy it, because Pi reads `settings.json` as plain JSON:

```jsonc
{
  "ext.pi-todo": {
    // Optional. true or false. Whether the widget starts collapsed in fullscreen mode. Default: false. Regular mode ignores it.
    "collapseWidgetByDefault": false
  },
  // Optional. Shared by every extension that uses the working message, and saved by /working-message.
  "workingMessage": {
    // Up to 1,000 component IDs in display order. Unlisted components follow in ID order. Default: none.
    "order": [
      "pi-agent-summary.elapsed",
      "pi-agent-summary.throughput",
      "pi-subagents.waiting",
      "pi-todo.activity"
    ]
  }
}
```

When a settings file is unreadable or its `ext.pi-todo` or `workingMessage` section is invalid, a warning names the file and that section is ignored.

Saving in `/working-message` writes only `workingMessage.order` to the global or trusted project `settings.json` shown in the menu, and keeps other settings.

## Docs

[Testing](docs/testing.md) lists the invariants and the manual terminal checks.
