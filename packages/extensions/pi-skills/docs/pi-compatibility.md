# Pi compatibility for maintainers

[pi-skills](../README.md)

> Last verified against Pi 1.10.0 with a source review of the Pi 1.9.1 to 1.10.0 changes, which also backs the [hook parity](#editor-trigger) and the version ranges under [Limitations](#limitations); package checks, the offline SDK test, the pi-t3-skills composition test, and the fingerprint check of this package's editor methods; and offline tmux runs of the installed CLI through the terminal launcher in regular and fullscreen mode. In both modes, a mid-prompt `/` opened a skills-only picker; **Enter** on an inline skill suggestion completed it without submitting; **Tab** completed `/skill:re` on a later line; idle **Alt+Enter** on an open skill suggestion inserted it and sent nothing; a leading `/` opened Pi's command picker; and a submission was captured as a skill link without the skill body. The regular-mode run also showed that the skill picker stayed open after typing `re`, **Enter** on a first-line `/skill:re` suggestion completed it without submitting, `and/or` opened no picker, **Escape** closed both pickers, and **Tab** completed the path after `Use /usr/lo`. The fullscreen-mode run showed a renamed skill in the picker after `/reload`. Not covered: in fullscreen mode, typing in an open skill picker, first-line **Enter**, `and/or`, **Escape**, and path completion; a submitted link to the renamed skill; a skill that typing removes from the picker, because both fixture skills match `re`; **Alt+Enter** while Pi is working, which last ran on Pi 1.7.0; page keys, undo, and suffix replacement in an open skill picker; the `/settings` skill-command toggle; other formats; other file completion, attachment completion, and other-extension completion; and native slash completion after leading whitespace.

## Upgrade procedure

Run the [offline terminal checks](testing.md#manual-checks).

## Checklist

Input expansion and completion must compose with Pi's existing providers and registered skill paths.

### Input expansion

[Input expansion](../src/index.ts) matches `/skill:<name>` tokens. The shared [skill-reference module](../../../utils/src/skill-reference.ts) owns the format schema, catalogue projection, substitution, and the native-insertion guard, whose Pi contract the utils [checklist](../../../utils/docs/pi-compatibility.md#checklist) owns.

The input hook in the same file passes the current commands. The [input chain](../../../libs/src/input-chain/index.ts) runs the transform at rank `100` from one `input` handler.

- [ ] Pi's `input` event runs before native skill insertion and prompt-template expansion.
- [ ] `getCommands()` reports each skill with its registered file path, which expansion inserts exactly.
- [ ] Leading references don't trigger Pi's native `<skill>` insertion or prompt-template expansion.
- [ ] Ordinary leading prompt-template commands still expand.
- [ ] Image attachments on an expanded prompt reach the model.
- [ ] Expanded steering and follow-up messages are delivered in TUI, print, JSON, and RPC modes.

### Settings and completion

The [skill-reference settings library](../../../libs/src/skill-reference-settings/index.ts) loads the format for the `ext.pi-skills` key, and [completion](../src/autocomplete.ts) owns suggestions.

- [ ] Pi's settings files and project trust give the documented format, and `/reload` updates it, without UI or settings writes.
- [ ] Skill suggestions come from Pi's current autocomplete provider, and Pi's `enableSkillCommands` setting turns them off.
- [ ] Skills whose full command name an extension command or prompt template also uses aren't suggested.
- [ ] Accepting a suggestion replaces the token around the cursor.
- [ ] **Tab** and **Enter** accept pi-skills suggestions without submitting the prompt; Pi's first-line picker keeps Enter-to-submit.
- [ ] File, attachment, and other command completion keep working.

### Editor trigger

The [editor wrapper](../src/editor.ts) composes with an earlier extension's editor factory and wraps the instance's `handleInput`. Pi's editor has no public way to open completion, so the wrapper calls the private `tryTriggerAutocomplete`. Its fingerprints also cover `requestAutocomplete`, which receives the request options.

- [ ] Pi's editor still opens its picker for a typed `/` only at the start of the message.
- [ ] Pi's editor still removes `/` from provider `triggerCharacters`.
- [ ] `tryTriggerAutocomplete()` without arguments starts a request with `force: false`, so a single suggestion opens the picker instead of being inserted.
- [ ] While the picker is open, Pi's editor sends a new request after typing, **Backspace**, **Delete**, and arrow moves, but not after word or line deletion, undo, or a jump to the line start.
- [ ] An editor with other method source stays unchanged, and Pi shows one warning.

The provider closes skill suggestions when the token ends, because Pi would list files there.

A source review of Pi 1.10.0, its documentation, and its extension examples found no complete public replacement for these hooks:

| Hook                                                   | Parity                                                                                                                                                        | Public API that Pi would need                                                                                                                   |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Instance assignment of the public `handleInput`        | Partial: `setEditorComponent` and `CustomEditor` subclasses own their own editor, and `onTerminalInput` runs before the edit without reporting the insertion. | Composable post-edit input handling on the installed editor                                                                                     |
| Private `tryTriggerAutocomplete` call                  | None: providers cannot register `/` as a trigger character, and an injected **Tab** is an explicit request that can insert a single suggestion.               | A non-forcing completion request on the active editor, or an opt-in contextual `/` trigger that leaves Pi's slash and file completion unchanged |
| Fingerprinted `requestAutocomplete`, called indirectly | None: `addAutocompleteProvider` supplies and applies suggestions but cannot start or schedule a request.                                                      | The same completion request API, with Pi's cancellation and stale-response checks and no implicit insertion                                     |

### Lifecycle

- [ ] After resource discovery and `/reload`, [expansion and completion](../src/index.ts) use the current skill paths, without duplicate providers or saved state.

## Limitations

- In Pi 1.7.0 to 1.10.0, **Alt+Enter** (`app.message.followUp`) first applies an open suggestion. Pi-skills suggestions have a slash-less prefix, so Alt+Enter inserts one and sends nothing.
- Replace the private `tryTriggerAutocomplete` call only when Pi offers the public API that the [editor trigger](#editor-trigger) table names.
- In Pi 1.6.0 to 1.10.0, with the default bindings, **Enter** on a suggestion falls through to submit only when its prefix starts with `/` and the text before the cursor is on the first line, starts with `/` after leading whitespace is removed, and contains no space after that `/`. The list layout follows the prefix alone, so inline skill suggestions keep the slash-less prefix and the default description width.
