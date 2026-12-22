# pi-editor-widgets

Pi puts each extension's widgets and statuses where that extension asks, so you can't choose what sits above the editor, below it, or in the footer. pi-editor-widgets lets you arrange, copy, and hide widgets, statuses, and Pi's built-in footer information in global and project layouts, and lets you switch the token display and the context display separately between a compact and a detailed view.

For example, open `/widgets` to move a git-status widget into the footer beside the model name, or show the token count above the editor.

Other extensions keep using Pi's ordinary `setWidget()` and `setStatus()` APIs; this extension only arranges what they contribute. It works in the interactive TUI, in regular and fullscreen modes.

## Controls

| Control                   | Effect                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------ |
| `/widgets`                | Open the layout menu in the interactive TUI. The command takes no arguments.               |
| Click the token display   | In fullscreen mode, switch only the token display between a compact and a detailed view.   |
| Click the context display | In fullscreen mode, switch only the context display between a compact and a detailed view. |

## Usage

1. Open `/widgets`, then choose a region, a row, and its contents. The menu uses Pi's `tui.select.up`, `tui.select.down`, `tui.select.confirm`, and `tui.select.cancel` keybindings. The default keys are **Up**, **Down**, **Enter**, and **Escape**.
2. Edit the layout with the keys shown in the menu:

   | Key                          | Action                                                                             |
   | ---------------------------- | ---------------------------------------------------------------------------------- |
   | **a**                        | Add a row in the row list, or a placement in a row.                                |
   | **Shift+Up**, **Shift+Down** | Move the selected row or placement.                                                |
   | **Delete**, **Backspace**    | Remove the selected row or placement. Removing the last copy hides that widget.    |
   | **Tab**, **Shift+Tab**       | Switch between global and project layouts. Project layouts need a trusted project. |

   Edits preview live but aren't saved yet. "Reset to defaults" also only previews.

3. Press **Ctrl+S** to save the layout you're viewing. If saving fails, your edits are kept so you can retry.
4. Use the displayed back key to go back, or **Ctrl+C** to close and discard unsaved edits. The back key also closes the menu at the region list.

If you remap a Pi selection keybinding onto a menu key, such as **a** or **Tab**, the selection action takes that key. **Ctrl+S** and **Ctrl+C** always save and close. The menu hints show only the keys that work.

While the fullscreen menu has focus, it takes all of Pi's transcript scrolling and prompt-jump keys, including **PageUp** and **PageDown**, so the transcript moves only after you close the menu. Pi's transcript search key, and keys that another extension intercepts, never reach the menu. On a short terminal, tall regions can still be clipped while the menu is open.

### Rows

Each region is a list of rows, and each row is a list of entries:

| Entry                 | Meaning                                                                                                                          |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `widget:<native-key>` | A widget registered with `setWidget()`.                                                                                          |
| `status:<native-key>` | A status registered with `setStatus()`.                                                                                          |
| `builtin:<name>`      | Built-in footer information: `cwd`, `git-branch`, `git-changes`, `session-title`, `no-session`, `tokens`, `context`, or `model`. |
| `separator`           | A divider.                                                                                                                       |
| `flex`                | Right-aligns the group that follows.                                                                                             |

- An entry can appear in several rows and regions; all copies share one widget instance, including its side effects. Moving, copying, or hiding a widget never creates or disposes it.
- Unlisted widgets get their own rows at the end of the region their extension requested, sorted by ID. Unlisted statuses share one footer row. Unlisted built-ins appear in their default footer groups, except `git-changes` and `no-session`, which stay hidden.
- Unknown IDs keep their positions, so a widget reappears where you put it once its extension loads. To hide something, list it in `hidden`; an empty region doesn't hide unlisted or future registrations.
- A row too narrow for its contents wraps whole items onto the next line instead of shrinking them. When the regions don't fit beside the editor, each gets a share of the free rows, and a region taller than its share ends with "… widgets clipped".
- An empty widget takes no space. In `aboveEditor`, shorter widgets in a multiline row align to the bottom, next to the editor; other regions align them to the top.
- Widgets that contain Kitty or iTerm2 images take full-width rows, and clipping stops before them. Pi's fullscreen mode turns off iTerm2 images, so those widgets show their text fallback there.

### Token and context displays

Regular mode shows full token details and, when known, context percentages. In fullscreen mode, both displays start compact, each keeps its own choice, and all copies of one display switch together. The choice resets on session start or `/reload`, and is never saved. The context display turns the warning colour above 70% and the error colour above 90%.

The detailed token display marks the cost `(sub)` for Kimi Coding and subscription logins, as Pi's footer does. Pi's footer also labels a Radius model `(sub)` or `(payg)` from the credit pool its last response reported; this display can't read that pool, so it shows a Radius model's cost without either label, because pi-ai doesn't flag Radius logins as subscriptions.

### Git changes

The optional "Git changes" item shows the lines added and removed by unstaged changes, the same for staged changes, and the number of untracked files after `U`, as in `+42 -11  [+10 -2]  U 3`. Staged counts are in brackets only when unstaged counts also show. A part with nothing to report is left out, and a clean repository shows nothing.

- The counts cover the whole repository that contains the working directory, as `git diff --numstat` counts them, and exclude ignored files.
- The counts update when the session starts, after each tool call and response, when the branch changes, and when Git's index changes. A `!` command updates them when it finishes, or when the agent finishes if it is running. A file edited outside Pi shows after the next of these.
- The item shows nothing outside a repository, when `git` is missing or fails, or when the commands take more than two seconds together.
- Git runs only while the item is placed in a row, with `--no-optional-locks`, so it never takes Git's index lock.

### No session

The optional "No session" item shows a crossed-out floppy disk icon (`󱙃`, U+F1643) in the warning colour while session saving is off, for example after starting Pi with `--no-session`. The icon needs a [Nerd Font](https://www.nerdfonts.com/); other fonts show a placeholder box.

## Configuration

Most users edit layouts with `/widgets`. To edit a layout as JSON, put the `ext.pi-editor-widgets` section in Pi's global `~/.pi/agent/settings.json` (or `$PI_CODING_AGENT_DIR/settings.json`), in `.pi/settings.json` in the current directory of a [trusted project](https://pi.dev/docs/latest/security#understand-project-trust), or in both. A project layout replaces the whole global layout; the two are never merged. A project without a layout inherits the saved global layout; to restore inheritance, remove the project's `layout` field, because the menu always saves an explicit layout. The extension reads layouts on session start, on `/reload`, and when you open `/widgets`.

This example shows every field. Remove the comments before you copy it, because Pi reads `settings.json` as plain JSON:

```jsonc
{
  "ext.pi-editor-widgets": {
    // Optional. Omit it to inherit the global layout, or in global settings to use the default layout. When present, aboveEditor, belowEditor, footer, and hidden are required, and no other fields are allowed.
    "layout": {
      // Rows above the editor. Each row lists widget:<key>, status:<key>, builtin:<name>, "separator", or "flex". Up to 1,000 rows, each with up to 1,000 entries; an ID is at most 4,096 characters. Default: no rows.
      "aboveEditor": [],
      // Rows below the editor, with the same entries and limits. Default: no rows.
      "belowEditor": [["widget:git-status"]],
      // Footer rows, with the same entries and limits. A row has each ID once and at most one "flex". Default: cwd, git-branch, and session-title, then tokens and context with model right-aligned.
      "footer": [
        ["builtin:cwd", "separator", "builtin:git-branch"],
        ["builtin:tokens", "separator", "builtin:context", "flex", "builtin:model"]
      ],
      // IDs to show nowhere. Up to 10,000 unique IDs, not counting builtin:git-changes and builtin:no-session, that are not placed in a row. Default: builtin:git-changes and builtin:no-session.
      "hidden": ["builtin:session-title", "builtin:git-changes"]
    }
  }
}
```

The whole settings file, including unrelated settings, is limited to 1 MiB. An invalid or unreadable layout shows a warning and falls back to the next scope, then to the defaults. A save never overwrites a malformed file or section; repair it at the path shown and press **Ctrl+S** again.

## Side effects

- This extension takes over the whole footer. If another extension also replaces the footer, a warning names the footer conflict, and this extension stops arranging widgets and statuses until you disable the other extension and run `/reload`. Native widgets and statuses keep working.
- Only **Ctrl+S** writes layout settings. Unrelated fields and settings symlinks are preserved.
- The "Git changes" item runs read-only `git` commands and watches the repository's Git directory while it is placed.
- Mouse input reaches widgets only in fullscreen mode.

## Docs

[Testing](docs/testing.md) lists the invariants that the tests protect.
