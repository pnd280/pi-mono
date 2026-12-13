# pi-profiles

Without profiles, you change Pi's model, thinking level, instructions, and MCP servers separately for each task; pi-profiles changes all four together with one key press or `/profile <name>`. MCP presets are named sets of MCP servers that you turn on and off on top of any profile with `/mcp-presets`.

A switch to a `plan` profile shows the notification `Profile plan`, and the right end of the editor's top border shows the selected profile:

```text
──────────────────────────────────────── plan ─
```

## Controls

| Control                             | Effect                                                                                                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Alt+I**                           | Switch to the next profile, in settings order. After the last profile, select no profile, and then the first profile again.                             |
| `/profile`                          | Open a searchable menu of the profiles, with each profile's model, thinking level, servers, presets, and prompts. **Ctrl+P** previews the full details. |
| `/profile <name>`                   | Switch to a profile.                                                                                                                                    |
| `/profile clear`                    | Select no profile.                                                                                                                                      |
| `pi --profile <name>`               | Start with a profile, in every mode, for example `pi -p --profile plan "Review the diff"`. `--profile clear` starts with none.                          |
| `/mcp-presets`                      | Open a searchable list of the MCP presets, marked `[x]` when on. **Enter** turns the selected preset on or off and keeps the list open.                 |
| `/mcp-presets <name>`               | Turn an MCP preset on or off.                                                                                                                           |
| `/mcp-presets clear`                | Turn all MCP presets off.                                                                                                                               |
| `pi --mcp-presets=<a,b>`            | Start with these comma-separated MCP presets, in every mode. `pi --mcp-presets=clear` starts with none.                                                 |
| Resume, `/fork`, `/tree`, `/reload` | Restore the branch's profile and MCP presets.                                                                                                           |

RPC mode shows plain selection lists instead of the menus.

## Usage

### Switching

A switch applies a profile to the current session only. It sets the profile's model, then its thinking level, adds its prompt texts to the system prompt, and registers its MCP servers in place of the previous profile's. No profile adds no texts and no servers, and keeps the model and thinking level.

- Without `thinking`, a model change can still change the level, because Pi applies the level its settings give that model. A level the model doesn't support becomes the nearest supported one, without a warning.
- The prompt texts follow Pi's append text, such as `APPEND_SYSTEM.md`, and the text of [pi-model-prompt](../pi-model-prompt/README.md), joined by blank lines. Files are read when settings load, so run `/reload` after you edit one.
- A switch is refused while the agent runs or another switch waits for its model. A profile whose model is unknown or has no configured credentials is not applied, and an error shows. Pi's credential check doesn't refresh a stored login.
- A run, tree navigation, or session change that starts during a switch waits for it.

### Profile change notices

When the profile differs from the one of the branch's previous run, the next run adds a `pi-profiles.notice` message after its prompt, so the model knows. It names the new profile and its description, or says the profile was cleared, or that it is no longer available, for example in a project that is no longer trusted. The branch's first run adds none, and switching away and back adds none. With [pi-tool-display](../pi-tool-display/README.md) loaded, a notice shows as a compact row such as `• Profile build → plan`.

### MCP servers

A profile's `mcpServers` run only while the profile is selected. Pi connects new and changed servers in the background after the switch; a server whose entry is unchanged keeps its connection.

- Entries go to Pi unchanged, so a relative `cwd` resolves from the session's working directory, unlike `appendSystemPrompts`.
- Pi checks each entry at the switch. A server that Pi refuses shows an error, and the switch applies without it.
- A server in `mcp.json` with the same name, or a name that differs only in `-` and `_`, wins over a profile server. pi-profiles cannot turn off or change `mcp.json` servers; give them `hidden` exposure there to keep their tools from the model.
- After a switch away from a server that is still connecting, a codemode call to its tools can wait until the attempt ends and then fail with `mcp__<server> has no tools`.
- Pi's MCP extension connects the servers that pi-profiles registers. Without it (`--no-extensions` or `--no-mcp`) and without another loaded extension that connects registered MCP servers, no profile or preset server connects, and Pi reports each registered server as an extension error.

### MCP presets

The active presets' servers register next to the selected profile's servers. The footer shows the active presets as `MCP: <names>`, in settings order.

- A switch to a profile with `mcpPresets` turns on exactly those presets; `[]` turns all off. A profile without `mcpPresets`, and `/profile clear`, keep the active presets.
- A preset that you turn on with `/mcp-presets` or `--mcp-presets` replaces a profile server with the same name, or a name that differs only in `-` and `_`. Turning it off brings the profile server back. Pi may then name the preset server's tools with a hash suffix.
- Two active presets never share a server name. `/mcp-presets` refuses a preset that clashes with an active one, and names the clash.
- Preset changes are refused while the agent runs or a switch is in progress.

### Sessions and startup

Each switch and preset change saves the profile name or the preset names and their settings scope in the session, never server entries. Resume, `/fork`, `/tree`, and `/reload` restore the branch's latest selection from the current settings: its texts, servers, and presets. A saved profile or preset that the current settings no longer supply from the same scope stays off, with a warning.

- Pi restores the model and thinking level on resume and `/fork`, but not on `/tree`; switch again after `/tree` to use the profile's model.
- `--profile` replaces the saved selection when Pi starts. Later sessions of the run keep their own selection, and use `--profile` only when they have none.
- `defaultProfile` applies only in the interactive terminal, to a branch without a selection and without `--profile`. No profile counts as a selection.
- A profile from `--profile` or `defaultProfile` replaces `--model` when it sets `model`, and `--thinking` when it sets `thinking` or changes the model.
- When Pi starts, a valid `--mcp-presets` replaces the saved presets and the startup profile's `mcpPresets`. Otherwise, `mcpPresets` of a `--profile` profile replace the saved presets, while those of a `defaultProfile` profile apply only to a branch without saved presets. In later sessions of the run, both apply only to such a branch.
- A valid `--profile` or `--mcp-presets` governs the first run after Pi starts. A tree navigation before that run, by `/tree` or by an extension, applies the flags again at the new point instead of restoring the branch. After that run starts, or after `/reload` or your own profile switch or preset change, `/tree` restores the branch.

## Configuration

Put the `ext.pi-profiles` section in global `~/.pi/agent/settings.json` (or `$PI_CODING_AGENT_DIR/settings.json`), in `.pi/settings.json` in the current directory of a [trusted project](https://pi.dev/docs/latest/security#understand-project-trust), or in both. Project settings apply only in a trusted project, because profiles select system prompt text and MCP servers. A project profile or preset replaces the global one with the same name, in its position, and the others follow the global ones; a project `defaultProfile`, even `null`, and a valid project `shortcut` replace the global ones. Run `/reload` after you edit settings or a prompt file.

This example shows every field. Remove the comments before you copy it, because Pi reads `settings.json` as plain JSON:

```jsonc
{
  "ext.pi-profiles": {
    // Optional. The profile for interactive sessions without a selection or --profile. Default: none.
    "defaultProfile": "build",
    // Optional. The key that switches to the next profile, in Pi key syntax. Pi skips a key that conflicts with a reserved one, with a warning. Default: "alt+i".
    "shortcut": "alt+i",
    // Optional. Up to 100 named sets of MCP servers in each file, listed in object key order.
    "mcpPresets": {
      // The key is the preset name: 1 to 64 characters, without whitespace, control characters, or commas. "clear" is reserved.
      "github": {
        // Optional. The text in the /mcp-presets list, up to 1,024 characters. Default: the server names.
        "description": "GitHub issues and pull requests",
        // Required. 1 to 32 MCP servers in the shape of Pi's mcp.json entries, with no two names that differ only in - and _. A project preset cannot use "auth".
        "mcpServers": {
          "github": { "url": "https://mcp.example.com/github" }
        }
      }
    },
    // Optional. Up to 100 profiles in each file.
    "profiles": [
      {
        // Required. Unique, 1 to 64 characters, without whitespace or control characters. "clear" is reserved.
        "name": "build",
        // Required. The text in the /profile list, up to 1,024 characters; profile change notices also send it to the model.
        "description": "Write and test code",
        // Optional. A provider/model-id reference. Omit it to keep the current model.
        "model": "anthropic/claude-sonnet-4-5",
        // Optional. off, minimal, low, medium, high, xhigh, or max. Omit it to leave the level to Pi.
        "thinking": "medium",
        // Optional. Up to 32 MCP servers in the shape of Pi's mcp.json entries. A project profile cannot use "auth", because a repository must not choose where a Pi login token goes.
        "mcpServers": {
          "tracker": { "url": "https://mcp.example.com/mcp" }
        },
        // Optional. Names of presets from either file that a switch turns on in place of the active ones. [] turns them all off. Omit it to keep the active presets. No preset may share a server name with mcpServers.
        "mcpPresets": ["github"]
      },
      {
        "name": "plan",
        "description": "Plan before changing files",
        "model": "openai-codex/gpt-6.2-sol",
        "thinking": "high",
        // Optional. Up to 32 UTF-8 files, up to 1 MiB each, added to the system prompt. A relative path resolves from the settings file's directory: the agent directory or the project's .pi directory.
        "appendSystemPrompts": ["profiles/plan.md"]
      }
    ]
  }
}
```

Settings problems show as warnings that start with `pi-profiles: global` or `pi-profiles: project`, or name the settings file when it can't be read or its `ext.pi-profiles` section is not an object; modes without a UI write them to stderr. An invalid profile or preset, including one with an unknown field, a duplicate name, an unreadable prompt file, or a reference to a missing or clashing preset, is skipped. An invalid `profiles` list or `mcpPresets` object ignores all of its entries in that file, and an unreadable settings file or a section that is not an object ignores that file's section. An invalid `--profile` or `--mcp-presets` shows an error and is ignored.

## Side effects

- A switch can change the system prompt and the declared tools, so the provider may not reuse its prompt cache for the next request.
- pi-profiles registers the servers of the selected profile and the active presets with Pi, which starts their processes or connects to their URLs.
- When profiles are configured, the interactive editor is wrapped to show the profile name. An extension that loads later and discards the earlier editor removes the name.
