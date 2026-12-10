# pi-profiles

Without profiles, you change Pi's model, thinking level, instructions, and MCP servers separately for each task; pi-profiles changes all four together with one key press or `/profile <name>`. MCP presets are named sets of MCP servers that you turn on and off on top of any profile with `/mcp-presets`.

A switch to a `plan` profile shows a notification:

```text
Profile plan
```

The right end of the editor's top border shows the selected profile:

```text
──────────────────────────────────────── plan ─
```

## Controls

| Control                             | Effect                                                                                                                                         |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| **Alt+I**                           | Switch to the next profile, in the order of the settings. After the last profile, select no profile, and then the first profile again.         |
| `/profile`                          | Open the [menu](docs/menu.md) of profiles in the interactive terminal.                                                                         |
| `/profile <name>`                   | Switch to a profile.                                                                                                                           |
| `/profile clear`                    | Select no profile.                                                                                                                             |
| `pi --profile <name>`               | Start with a profile, in every mode, for example `pi -p --profile plan "Review the diff"`.                                                     |
| `pi --profile clear`                | Start with no profile.                                                                                                                         |
| `/mcp-presets`                      | Open the [list of MCP presets](docs/menu.md#mcp-presets-menu) and turn them on or off. RPC mode shows a plain list.                            |
| `/mcp-presets <name>`               | Turn an [MCP preset](docs/mcp.md#mcp-presets) on or off.                                                                                       |
| `/mcp-presets clear`                | Turn all MCP presets off.                                                                                                                      |
| `pi --mcp-presets=<a,b>`            | Start with these comma-separated MCP presets, in every mode, for example `pi --mcp-presets=github`. `pi --mcp-presets=clear` starts with none. |
| Resume, `/fork`, `/tree`, `/reload` | Restore the branch's profile and MCP presets; see [profiles across sessions](docs/sessions.md).                                                |

## Configuration

Put the `ext.pi-profiles` section in Pi's global `~/.pi/agent/settings.json` (or `$PI_CODING_AGENT_DIR/settings.json`), in `.pi/settings.json` in the current directory of a [trusted project](https://pi.dev/docs/latest/security#understand-project-trust), or in both. Project settings apply only in a trusted project, because profiles select system prompt text and MCP servers. When both files set the section, the project settings take precedence. Run `/reload` after you edit settings or a prompt file.

This example shows every field. Remove the comments before you copy it, because Pi reads `settings.json` as plain JSON:

```jsonc
{
  "ext.pi-profiles": {
    // Optional. The profile for interactive sessions without a selection or --profile. Default: none.
    "defaultProfile": "build",
    // Optional. The key that switches to the next profile, in Pi key syntax. Default: "alt+i".
    "shortcut": "alt+i",
    // Optional. Named sets of MCP servers in each settings file, which /mcp-presets turns on and off with any profile. Omit it to add no presets from this file.
    "mcpPresets": {
      // The key is the preset name: unique, 1 to 64 characters, without whitespace, control characters, or commas. "clear" is reserved.
      "github": {
        // Optional. The text in the /mcp-presets list, up to 1,024 characters. Default: the server names.
        "description": "GitHub issues and pull requests",
        // Required. 1 to 32 MCP servers in the shape of Pi's mcp.json entries. A project preset cannot use "auth".
        "mcpServers": {
          "github": { "url": "https://mcp.example.com/github" }
        }
      }
    },
    // Optional. Up to 100 profiles in each settings file. Omit it to add no profiles from this file.
    "profiles": [
      {
        // Required. Unique, 1 to 64 characters, without whitespace or control characters. "clear" is reserved.
        "name": "build",
        // Required. The text in the /profile list, up to 1,024 characters; profile change notices also send it to the model.
        "description": "Write and test code",
        // Optional. A provider/model-id reference. Omit it to keep the current model.
        "model": "anthropic/claude-sonnet-4-5",
        // Optional. off, minimal, low, medium, high, xhigh, or max. Pi limits it to what the model supports. Omit it to leave the level to Pi.
        "thinking": "medium",
        // Optional. Up to 32 MCP servers in the shape of Pi's mcp.json entries. Omit it to add no servers. They run only while this profile is selected. A project profile cannot use "auth".
        "mcpServers": {
          "tracker": { "url": "https://mcp.example.com/mcp" }
        },
        // Optional. Names of MCP presets from either settings file that a switch to this profile turns on, in place of the active ones. [] turns them all off. Omit it to keep the active presets.
        "mcpPresets": ["github"]
      },
      {
        "name": "plan",
        "description": "Plan before changing files",
        "model": "openai-codex/gpt-6.2-sol",
        "thinking": "high",
        // Optional. Up to 32 text files that are added to the system prompt, up to 1 MiB each. Omit it to add no text. A relative path resolves from the directory of the settings file: the agent directory or the project's .pi directory.
        "appendSystemPrompts": ["profiles/plan.md"]
      }
    ]
  }
}
```

Here `~/.pi/agent/profiles/plan.md` contains the instructions for the `plan` profile, for example `Plan only. Do not change files.`

## Side effects

- Each switch adds a selection entry to the session file, and each MCP preset change adds an entry with the names of the active presets, and Pi records the model and thinking changes there. Profile changes also save [profile change notices](docs/switching.md#profile-change-notices) and, where needed, hidden run records; see [profiles across sessions](docs/sessions.md#restoration). pi-profiles writes no other files.
- A switch can change the system prompt, and the profile's MCP servers can add or remove declared tools, so the provider may not reuse its prompt cache for the next request.
- pi-profiles registers the MCP servers of the selected profile and the active presets with Pi, which starts their processes or connects to their URLs. pi-profiles makes no network requests itself.
- In the interactive terminal, when profiles are configured, pi-profiles replaces the editor with the same editor plus the profile name. It keeps the editor of an extension that loaded earlier. An extension that loads later and discards the earlier editor removes the profile name.
- In the interactive terminal, while MCP presets are active, pi-profiles sets a footer status that lists them; see [MCP presets](docs/mcp.md#mcp-presets).

## Docs

- [Profile settings](docs/configuration.md): merge rules, limits, and warnings for invalid settings.
- [Profile switches](docs/switching.md): effects of switching, using no profile, and switch failures.
- [Profile MCP servers](docs/mcp.md#profile-mcp-servers): defining MCP servers in a profile.
- [MCP presets](docs/mcp.md#mcp-presets): toggling sets of MCP servers alongside any profile.
- [Profile menu](docs/menu.md): the `/profile` and `/mcp-presets` menus.
- [Profiles across sessions](docs/sessions.md): resume, fork, `/tree`, `/reload`, and starting with a profile.
- [Profiles internals](docs/internals.md): the selection, MCP preset mechanics, and the editor label.
- [Testing](docs/testing.md): invariants and test coverage.
- [Pi compatibility](docs/pi-compatibility.md): host contracts to verify when upgrading Pi.
