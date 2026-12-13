# pi-session-utils

Conversations started with `--no-session` are lost when Pi exits, and Pi has no built-in way to start an empty session linked to the current one. This extension adds `/sesh` commands and a `--parent-session` flag for both gaps, plus optional session naming that you turn on in settings.

In a conversation started with `pi --no-session`, wait until the agent is idle, then save it:

```text
/sesh persist
```

## Controls

| Control                          | Effect                                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `/sesh persist`                  | Save the active branch of an unsaved session, and switch to the new saved session.                           |
| `/sesh create-empty-child`       | Switch to an empty session whose parent is the current session.                                              |
| `/sesh auto-name`                | Generate a new session title from the current branch. Needs [configuration](#configuration).                 |
| `/sesh auto-name clear`          | Clear the title, even when naming isn't configured.                                                          |
| `pi --parent-session <path\|id>` | Start an empty child of a session file or an exact session ID, for example `pi --parent-session SESSION_ID`. |
| `/name My session`               | Pi's command. Also cancels pending naming and stops automatic naming until the session is loaded again.      |

## Usage

### Save an unsaved session

`/sesh persist` copies the active branch of a session that isn't saved to a file into a new file, with a new session ID, in the default session directory for the working directory. The copy keeps the parent link, the session name, and the labels of the copied entries. It does nothing for a session that is already saved.

### Child sessions

A child session starts empty and records its parent's path as metadata; the model doesn't see it, and the parent file is never modified. To copy history instead, use `/clone` or `/fork`.

- `/sesh create-empty-child` needs the current session saved to a file. Pi writes the file only after the first message, so send one first.
- `--parent-session` takes a path, resolved from the launch directory, or an exact session ID, looked up in Pi's default session directories and the directory from `--session-dir` or `PI_CODING_AGENT_SESSION_DIR`. For a parent elsewhere, such as a directory set only by the `sessionDir` setting, pass its path.
- A missing ID stops startup, and so does an ID that several files share, as after Pi's `/import`. Pass the path to pick one.
- The child starts in the launch directory, even when the parent belongs to another project. With `--no-session` it is unsaved until you run `/sesh persist`.
- `--parent-session` can't be combined with `--continue`, `--resume`, `--session`, `--session-id`, or `--fork`. Pi handles those options before extensions load, so it can still open a session or show the `--resume` picker before it rejects the combination.

### Busy agent

`persist` and `create-empty-child` refuse to run while the agent is busy, instead of queueing. `create-empty-child` then shows a `pi --parent-session` command that you can run in another terminal, except on native Windows.

### Naming

With `autoTitle` on, an unnamed saved session gets one silent naming attempt per load, after the first user message. The title is saved only when the agent run ends without an abort. `/sesh auto-name` works at any time, even while the agent runs, and reports its result as a notification, which print and JSON modes don't show.

| Trigger           | Text sent to the title model                                                                                |
| ----------------- | ----------------------------------------------------------------------------------------------------------- |
| Automatic         | The first 4,000 characters of the first non-empty user message on the branch.                               |
| `/sesh auto-name` | The newest 4,000 characters of user and assistant text on the branch. Images, tools, and thinking stay out. |

- Titles are at most 80 characters. A request times out after 15 seconds and is not retried; on failure the name is unchanged.
- Setting or clearing a name, tree navigation, a new `/sesh auto-name`, and ending or replacing the session cancel a generation in progress.
- Print and JSON modes don't wait at exit for an automatic title, so it may not be saved.

## Configuration

Naming is off until you add a `titleModel` under the `ext.pi-session-utils` key. Put the key in global `~/.pi/agent/settings.json` (or `$PI_CODING_AGENT_DIR/settings.json`), or in `.pi/settings.json` in the current directory of a [trusted project](https://pi.dev/docs/latest/security#understand-project-trust). A project's fields override the global fields, and fields it leaves out are inherited. Run `/reload` to apply changes.

This example shows every field. Remove the comments before you copy it, because Pi reads `settings.json` as plain JSON:

```jsonc
{
  "ext.pi-session-utils": {
    // Optional. The model for naming. Without it, naming is off.
    "titleModel": {
      // Required after merging. provider/model-id, available in Pi. The provider ID can't contain "/". No fallback to the active model.
      "model": "provider/model-id",
      // Required after merging. off, minimal, low, medium, high, xhigh, or max. A level that the model doesn't support is rejected, not adjusted.
      "thinkingLevel": "off"
    },
    // Optional, default false. Name unnamed sessions automatically. /sesh auto-name works either way.
    "autoTitle": true
  }
}
```

An unreadable settings file, a file over 1 MiB, an invalid value, an unknown key, or an incomplete merged `titleModel` turns naming off; saving and child sessions keep working. An unreadable or invalid settings section also shows a warning naming the file when the session starts. An incomplete `titleModel` shows no warning: automatic naming does nothing, and `/sesh auto-name` reports the problem.

## Side effects

- `persist` writes one JSONL file with the active branch, including tool results and extension data. Cancelling the switch removes the file; if the switch fails, the file is kept and you can open it with `/resume`.
- Naming sends conversation text to the title model, which may cost money. Pi's footer cost and `/session` stats include the usage of each title response, even a rejected or cancelled one.
- `--parent-session` patches Pi's session manager in memory until the startup session is built.
