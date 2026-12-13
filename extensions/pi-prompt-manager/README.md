# pi-prompt-manager

Prompts you submit in Pi's TUI scroll out of reach just when you want to reuse one. pi-prompt-manager keeps a private history of those prompts, with a retention that you set, and lets you save drafts to come back to, with launch shortcuts that you can change.

Press **Ctrl+R** to search past prompts and put one back in the editor; it is never submitted for you.

## Controls

| Control                                     | Effect                                                                                        |
| ------------------------------------------- | --------------------------------------------------------------------------------------------- |
| **Ctrl+R**                                  | Open "History". Change the key with [`shortcuts.history`](#configuration).                    |
| **Ctrl+Shift+S**                            | Save the editor text as a draft. Change the key with [`shortcuts.saveDraft`](#configuration). |
| `/prompts` or `/prompts history`            | Open "History".                                                                               |
| `/prompts drafts` or `/prompts drafts list` | Open "Saved drafts".                                                                          |
| `/prompts save`                             | Save the editor text if it isn't blank; otherwise open drafts.                                |
| `/prompts drafts add <text>`                | Save the arguments, trimmed and taken literally, as a draft. The editor is unchanged.         |
| `/prompts drafts show <n>`                  | Inspect draft number _n_ without restoring it.                                                |
| `/prompts drafts copy <n>`                  | Copy draft number _n_.                                                                        |
| `/prompts drafts restore <n>`               | Replace the editor text with draft number _n_ and keep the draft.                             |
| `/prompts drafts restore-and-delete <n>`    | Restore draft number _n_, then try to delete it.                                              |
| `/prompts drafts delete <n>`                | Delete draft number _n_ without the browser's confirmation.                                   |

Draft numbers start at 1, newest first, across the whole collection, not the filtered browser list. Each command reloads the collection, so another session can change the numbering.

## Usage

The extension runs only in the interactive TUI, on local storage, on Linux, macOS, WSL, or native Windows. In RPC, print, and JSON modes it stays inactive and reads neither settings nor storage.

### Capture

Each prompt that you submit is captured into "History", trimmed, before templates and skills expand, including steering and follow-up messages that you later withdraw. Slash commands that extensions handle, extension-generated input, and custom messages aren't captured, and existing session history isn't imported. A capture whose text matches the latest entry is skipped. "History" shows only the newest occurrence of each prompt, but older duplicates stay stored and count toward retention.

### Save and restore

**Ctrl+Shift+S** saves the editor text, with pastes expanded and surrounding whitespace kept. Each save creates a separate draft. The editor is cleared only if its text hasn't changed since and you haven't restored anything; a failed save leaves it as it was. If your terminal sends **Ctrl+S** instead, change `saveDraft`. Typing `/prompts save` usually opens drafts instead, because Pi clears the command from the editor before handling it.

Restoring replaces the editor text without submitting it or adding it to Pi's editor history. Pi may normalise tabs and line endings, and text containing unsafe terminal controls isn't restored. If a restore-then-delete fails to delete, the restored text stays in the editor.

### Browser

| Key                                 | Action                                                          |
| ----------------------------------- | --------------------------------------------------------------- |
| **Enter**                           | Restore the selection and close.                                |
| **Ctrl+C**                          | Copy without closing. It never closes the browser.              |
| **Tab**, **Shift+Tab**              | Switch between "History" and "Saved drafts".                    |
| **Ctrl+P**                          | Show the full text with an absolute timestamp.                  |
| **Alt+Enter**                       | In drafts, restore, then try to delete.                         |
| **Delete** twice within 1.5 seconds | Delete the selection. Any other input cancels the confirmation. |
| **Escape**                          | Close the preview, then the browser.                            |

- Copy, cancel, confirm, selection, and paging follow Pi's `tui.input.copy` and `tui.select.*` keybindings; the other keys are fixed, and a configured action overrides a fixed key it conflicts with. The hints show only keys that work. The browser opens only when `tui.select.cancel` has a key that is neither **Ctrl+C** nor a copy key.
- Search ignores case and repeated whitespace, and ranks literal phrases first, then matches of every term, then fuzzy matches. "History" starts with the editor text as its search when that text is a single line under 100 characters.
- Nothing refreshes in the background; switch collections or reopen the browser to see changes from other sessions or to retry a failed read.
- The browser needs at least 40 columns by 10 rows. Short terminals get an overlay, taller ones an inline view. In fullscreen mode, the inline browser takes all of Pi's transcript scrolling and prompt-jump keys while it has focus, including ones it doesn't use, so the transcript moves only after you close it. Pi's transcript search key, and keys that another extension intercepts, never reach the browser.

## Configuration

Add an `ext.pi-prompt-manager` key to the global `~/.pi/agent/settings.json` (or `$PI_CODING_AGENT_DIR/settings.json`). Project settings are ignored. Run `/reload` to apply changes.

This example shows every field with its default. Remove the comments before you copy it, because Pi reads `settings.json` as plain JSON:

```jsonc
{
  "ext.pi-prompt-manager": {
    // Optional. How many history entries to keep. Default: 250. Numbers are floored and clamped to 1–5,000; numeric strings are invalid. Lowering it takes effect on the next capture.
    "historyRetention": 250,
    // Optional. Keys in Pi key syntax for each action. An empty list disables the action, and an invalid list uses the default.
    "shortcuts": {
      // Optional. The keys that open "History". Default: ["ctrl+r"].
      "history": ["ctrl+r"],
      // Optional. The keys that save the editor text as a draft. Default: ["ctrl+shift+s"].
      "saveDraft": ["ctrl+shift+s"]
    }
  }
}
```

Shortcuts use [Pi key syntax](https://pi.dev/docs/latest/keybindings#key-syntax).

- Each invalid field falls back to its default with a warning. An unreadable global settings file, or one larger than 1 MiB, uses all defaults with a warning.
- When a key appears in both lists, `history` keeps it, with a warning. When it matches a shortcut of another pi-mono extension, such as pi-profiles, neither extension registers it. Pi may also warn about built-in keys, such as **Ctrl+R** for session renaming.

## Limits

| Limit             | History                 | Saved drafts                |
| ----------------- | ----------------------- | --------------------------- |
| Text of one entry | 64 KiB of UTF-8         | 256 KiB of UTF-8            |
| Entries           | `historyRetention`      | 1,000                       |
| Collection file   | 8 MiB                   | 16 MiB                      |
| When full         | Drop the oldest entries | Refuse to save; never evict |

Each session queues at most 250 captures and 8 MiB of text for storage; when the queue is full, or storage fails, captures are skipped with one warning per session and never retried. Saving or deleting waits at most two seconds for another session's lock, then reports contention.

## Side effects

- Prompt text is stored unencrypted, protected by file permissions, in `~/.pi/agent/pi-prompt-manager/<SHA-256 of the real working directory>/history.json` and `drafts.json` (`PI_CODING_AGENT_DIR` replaces `~/.pi/agent`). Collections persist with `--no-session`, and each real working directory, not each session, has its own.
- Browsing may create these directories and repair their permissions. Notifications never include prompt text.
- Copying sends the stored text, including control characters, to macOS `pbcopy`, Wayland `wl-copy`, X11 `xclip` or `xsel`, or WSL `powershell.exe`, and times out after five seconds. SSH and native Windows have no clipboard support, and there's no OSC 52 fallback. On WSL the text ends at the first NUL character, and on macOS text that begins with an RTF or EPS header is stored in that format.

## Docs

[Storage and recovery](docs/storage.md): storage requirements, the document format, read-only and unavailable collections, and manual repair. [Testing](docs/testing.md) lists the invariants and manual checks for maintainers.
