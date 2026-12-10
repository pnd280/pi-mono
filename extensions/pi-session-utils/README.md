# pi-session-utils

Conversations started with `--no-session` are lost when Pi exits, and Pi has no built-in way to start an empty session linked to the current one. This extension adds `/sesh` commands and a `--parent-session` flag for both gaps, plus optional automatic session naming that you turn on in settings.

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

### Session operations

`persist` saves an _ephemeral_ session, one that isn't saved to a file, such as one started with `--no-session`. `create-empty-child` starts an empty child of a saved session. Both work only while the agent is idle; [session operations](docs/sessions.md) gives the rules.

### Start a child from the CLI

With the extension loaded:

```sh
pi --parent-session /path/to/parent.jsonl
```

The child starts empty, in the launch directory. [Parent lookup](docs/sessions.md#parent-lookup-from-the-cli) gives the rules, including session IDs and `--no-session`.

### Automatic session names

With `autoTitle` turned on, unnamed saved sessions are named automatically, and `/sesh auto-name` generates a new title at any time. [Automatic naming](docs/naming.md) gives the rules and what text is sent.

## Configuration

Naming is off until you add a `titleModel` section under the `ext.pi-session-utils` key in Pi's [settings.json](https://pi.dev/docs/latest/settings), and automatic naming also needs `autoTitle` set to `true`. Put the key in global `~/.pi/agent/settings.json` (or `$PI_CODING_AGENT_DIR/settings.json` when set), or in `.pi/settings.json` in the current directory of a [trusted project](https://pi.dev/docs/latest/security#understand-project-trust). Parent directories aren't searched. Run `/reload` to apply changes.

- A trusted project's fields override the global fields, so a project can turn `autoTitle` off or on and keep the global title model.
- Fields that a project leaves out are inherited from the global settings.
- Both `titleModel` fields are required after merging. There are no defaults, no environment variables, and no fallback to the active model.
- Invalid settings turn off naming, but not saving or child sessions. [Settings errors](docs/naming.md#settings-errors) lists what counts as invalid.

This example shows every field. Remove the comments before you copy it, because Pi reads `settings.json` as plain JSON:

```jsonc
{
  "ext.pi-session-utils": {
    // Optional. The model for /sesh auto-name and automatic naming. When neither the global nor the project settings set it, naming is off.
    "titleModel": {
      // Required after merging. The model for naming, as provider/model-id, available in Pi. The provider ID can't contain "/". Authentication uses Pi's provider configuration.
      "model": "provider/model-id",
      // Required after merging. off, minimal, low, medium, high, xhigh, or max. A level that the model doesn't support is rejected, not adjusted.
      "thinkingLevel": "off"
    },
    // Optional, default false. Name unnamed sessions automatically. /sesh auto-name works either way.
    "autoTitle": true
  }
}
```

To turn off automatic naming in a trusted project, set `"autoTitle": false` in its `.pi/settings.json`, then reload. To turn off all naming, remove `titleModel` from the global settings and from the settings of every project that sets it, then reload. To turn off the whole extension, use Pi's [extension configuration](https://pi.dev/docs/latest/packages#select-package-resources).

## Side effects

- `persist` writes one JSONL file with the active branch, including prompts, tool results, and extension data. Cancelling removes the new file; if the switch fails, the file is kept so you can recover it.
- Child sessions record the parent's path without modifying the parent file.
- `--parent-session` temporarily patches Pi in memory; see [Pi compatibility](docs/pi-compatibility.md).
- Saving and child sessions make no model or network requests.
- When configured, naming sends [selected conversation text](docs/naming.md#what-is-sent) to the chosen model, which may cost money. Pi's footer cost and `/session` stats include [naming costs](docs/naming.md#cost).
- Naming leaves conversation messages and settings unchanged, and its usage records don't reach the model.

## Docs

- [Session operations](docs/sessions.md): exact rules for `persist`, `create-empty-child`, and busy agents.
- [Parent lookup](docs/sessions.md#parent-lookup-from-the-cli): passing a parent by ID and combining `--parent-session` with other session options.
- [Session directories](docs/sessions.md#session-directories): custom session directory handling.
- [Automatic naming](docs/naming.md): what text is sent, what cancels naming, and print, JSON, and RPC mode behaviour.
- [Testing](docs/testing.md): running and changing tests.
- [Pi compatibility](docs/pi-compatibility.md): host contracts to verify when upgrading Pi.
