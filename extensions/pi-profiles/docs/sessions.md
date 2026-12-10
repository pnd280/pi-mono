# Profiles across sessions

[pi-profiles](../README.md)

## Restoration

- Each switch, also to no profile, saves the selection in the session. The model does not see it. The selection names the profile and its settings scope (`global` or `project`), but keeps none of its server entries, which can contain secrets in `env` or `headers`.
- [Profile change notices](switching.md#profile-change-notices) are derived from the saved branch, so they carry across resume, `/fork`, `/tree`, and `/reload`. When the settings did not supply a run's selected profile and no notice records that, the run saves a `pi-profiles.run` entry after its response, which the model does not see, so that the next run compares with no profile.
- Resume, `/fork`, and `/tree` use the latest selection on the branch, and add its texts to the system prompt.
- A selection whose profile the current settings no longer supply from the same settings scope restores none of the profile's texts. For example, after you deny trust to a project, its project profile does not apply, also when a global profile has the same name.
- Resume, `/fork`, `/tree`, and `/reload` register the servers of the branch's restored selection from the current settings; see [MCP servers](switching.md#mcp-servers). `/tree` to a branch with another selection changes the servers. A branch with no selection, or a selected profile that is no longer configured, registers no profile servers, but the active presets still register theirs.
- Each [MCP preset](mcp.md#mcp-presets) change, and each switch that changes the presets, saves the names and settings scopes of the active presets, never their server entries. Resume, `/fork`, `/tree`, and `/reload` turn on the presets of the branch's latest preset entry, from the current settings, and register their servers. A saved preset that the current settings no longer supply from the same scope stays off, with a warning: after you deny trust to a project, its project presets stay off, also when a global preset has the same name. Of two saved presets whose servers now clash, the one listed later in settings stays off, with a warning. When a session starts, these warnings show only when the restored presets stay active, not when `--mcp-presets` or a startup profile's `mcpPresets` replaces them; see [startup profile](#startup-profile).
- `/reload` keeps the selection.
- Pi restores the model and the thinking level of the branch on resume and `/fork`, but not on `/tree`. After `/tree`, switch again to use the profile's model.
- After `/tree`, your next prompt saves the current thinking level when the branch already has a saved level and that level, as the current model supports it, differs from the current one. A later resume or `/fork` then restores the current level.

## Startup profile

- `--profile` applies when Pi starts, in every mode. It replaces the selection of a session that you open with `--continue`, `--resume`, `--session`, or `--fork`.
- Later sessions in the same run, for example after `/new` or `/resume`, keep their own selection. On a branch without a selection, `--profile` applies instead of `defaultProfile`.
- `defaultProfile` applies when an interactive session starts on a branch without a selection and without `--profile`, including resumed sessions from before you used profiles.
- No profile is a selection, so after `/profile clear` the default profile does not apply to that branch.
- At session start, pi-profiles applies the selection, `--profile`, or `defaultProfile` after the startup work of [pi-nested-instructions](../../pi-nested-instructions/README.md). So the selection entry follows its startup messages in every load order.
- When Pi starts, the servers of the profile from `--profile` or `defaultProfile` register, or else those of the restored selection, together with those of the active MCP presets.
- A profile from `--profile` or `defaultProfile` replaces `--model` when it sets `model`, and `--thinking` when it sets `thinking` or changes the model; see [model and thinking level](switching.md#model-and-thinking-level).
- Print, JSON, and RPC modes, including subagents, never apply `defaultProfile`. Without `--profile`, they keep the model they were given, and a resumed session's saved selection still [restores its texts and servers](#restoration).

### Startup MCP presets

A session starts with the branch's [restored presets](#restoration) unless a row below applies. The startup profile is the profile from `--profile` or `defaultProfile` that applies at session start, as above. An [invalid `--mcp-presets` value](configuration.md#errors) is ignored, so the other rows decide.

| Source                                                                    | When Pi starts                                                                                                                                                                     | Later sessions in the same run, such as after `/new`, `/resume`, or `/fork` |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| A valid `--mcp-presets`                                                   | Its presets replace the saved presets and the startup profile's `mcpPresets` (so presets that only the profile names never connect), also when the startup profile does not apply. | Its presets apply only on a branch without a saved preset entry.            |
| `mcpPresets` of a startup profile from `--profile`, without the flag      | They replace the saved presets, as at any [switch](switching.md#mcp-presets).                                                                                                      | They apply only on a branch without a saved preset entry.                   |
| `mcpPresets` of a startup profile from `defaultProfile`, without the flag | They apply only on a branch without a saved preset entry.                                                                                                                          | They apply only on a branch without a saved preset entry.                   |
