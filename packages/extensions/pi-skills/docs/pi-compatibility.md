# Pi compatibility for maintainers

[pi-skills](../README.md)

> Last verified against Pi 1.9.1 with package checks, offline tests, the fingerprint check of this package's editor methods, a source review of the Pi 1.9.0 to 1.9.1 changes, and an offline fullscreen tmux run of the terminal launcher: the skill picker with filtering and **Escape**, **Enter** on an inline skill suggestion, **Tab** completion of `/skill:re`, Pi's picker for a leading `/`, and a captured submission. Not covered: the offline tmux run in regular mode of **Alt+Enter** on an open skill suggestion, idle and while Pi is working, which last ran on Pi 1.7.0; the other manual terminal checks, including page keys in an open skill picker and **Enter** on an inline skill suggestion in regular mode; and native slash completion after leading whitespace.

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

### Lifecycle

- [ ] After resource discovery and `/reload`, [expansion and completion](../src/index.ts) use the current skill paths, without duplicate providers or saved state.

## Limitations

- In Pi 1.7.0 to 1.9.1, **Alt+Enter** (`app.message.followUp`) first applies an open suggestion. Pi-skills suggestions have a slash-less prefix, so Alt+Enter inserts one and sends nothing.
- If Pi adds a public way to open completion, replace the private `tryTriggerAutocomplete` call that the [editor trigger](#editor-trigger) depends on.
- In Pi 1.6.0 to 1.9.1, with the default bindings, **Enter** on a suggestion falls through to submit only when its prefix starts with `/` and the text before the cursor is on the first line, starts with `/` after leading whitespace is removed, and contains no space after that `/`. The list layout follows the prefix alone, so inline skill suggestions keep the slash-less prefix and the default description width.
