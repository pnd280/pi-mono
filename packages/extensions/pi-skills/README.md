# pi-skills

Pi on its own recognises `/skill:<name>` only at the start of a prompt, where it pastes in the whole skill. With this extension, `/skill:<name>` anywhere in a prompt becomes a link to the skill's file in a format that you can configure, typing `/` mid-prompt opens skill completion, and [T3 Code](https://github.com/pingdotgg/t3code) skill chips become the same links instead of pasted skill contents.

For a skill registered at `/skills/review/SKILL.md`, this prompt:

```text
Use /skill:review then $review
```

reaches the model as (`$review` only in a Pi that T3 Code starts):

```text
Use [/skill:review](</skills/review/SKILL.md>) then [/skill:review](</skills/review/SKILL.md>)
```

## Controls

| Control                                                                 | Effect                                                                                                                                                       |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/skill:<name>` in a prompt                                             | Becomes a link to the skill's file in the configured format, anywhere in the prompt, including at its start, instead of Pi pasting in the skill.             |
| Type `/` at the start of a token                                        | Open the skill picker, except at the start of the first line. The text after `/` filters the skills.                                                         |
| **Tab** after `/skill:` at a token start                                | Complete the skill name, also mid-prompt or on a later line. With the picker closed, **Tab** on other tokens, such as `/usr/lo`, keeps Pi's file completion. |
| **Enter** or **Tab** on a skill suggestion                              | Insert `/skill:<name>` and a space in place of the whole token, without submitting. In Pi's own first-line picker, **Enter** accepts and submits.            |
| **Alt+Enter** on a skill suggestion                                     | Insert the suggestion and send nothing.                                                                                                                      |
| **Up** after `/reload` or a session switch, such as `/new` or `/resume` | Recall only the prompts sent since then, because the extension's editor starts with an empty prompt history.                                                 |

## Usage

The reference stays plain prompt text: Pi doesn't insert the skill's contents, and the model isn't guaranteed to read the file.

- A token changes only when it is separated by whitespace and matches a registered skill exactly, also inside fenced code. Attached punctuation, such as `/skill:review,`, stops it from matching. References already in the current format aren't changed again.
- Expansion covers what you type, steering and follow-up messages, and extension `sendUserMessage()` calls. It doesn't cover commands that Pi handles before extensions see the input, text produced by prompt templates, or custom `sendMessage()` messages.
- If a leading reference could run a skill or prompt-template command, for example with the format `"{command} ({path})"`, a space is added before it to keep it literal.
- Pi's `enableSkillCommands` setting (in `/settings`) turns completion off, not expansion. A skill isn't suggested when an extension command or prompt template has its full command name, such as `skill:review`.
- The picker closes when no skill matches, when you type a space, or when you delete the `/`. Word deletion, undo, and some cursor jumps can leave old suggestions showing; press **Escape**. Editing the token doesn't reopen the picker; delete the token and type `/` again.
- `/` opens no picker when the installed Pi version isn't supported or an earlier extension provides a non-Pi editor (Pi shows a warning), or when a later extension replaces the editor without wrapping it (no warning). `/skill:` with Pi's completion key still works in an editor that supports Pi's autocomplete providers.

### T3 Code skill chips

T3 Code sends a skill chip as `$<name>` text and adds a `<skill>` block with the skill's contents. In Pi sessions where T3 Code sets the `T3_PI_MCP_EXTENSION_PATH` environment variable, each `$<name>` chip that matches a registered skill becomes a reference, and T3 Code's blocks are removed. Elsewhere, `$<name>` stays as typed. The variable is read at startup and on `/reload`.

- The blocks are removed only when the end of the prompt is exactly the text that T3 Code adds for its chips. Otherwise, for example when a skill file changes between the two reads or another extension changes the prompt in between, the blocks stay and the chips still change. A prompt that ends with exactly those blocks loses them, also when you typed them.
- A skill path or format that contains a whitespace-separated `$<name>` of a registered skill, such as the format `"{path} $review"`, isn't supported: T3 Code can read it as a chip and add that skill's block.

## Configuration

Put the `ext.pi-skills` section in Pi's global `~/.pi/agent/settings.json` (or `$PI_CODING_AGENT_DIR/settings.json`), or in `.pi/settings.json` in the current directory of a [trusted project](https://pi.dev/docs/latest/security#understand-project-trust). A trusted project's format overrides the global one; parent directories aren't read. Run `/reload` after you edit settings.

This example shows every field. Remove the comments before you copy it, because Pi reads `settings.json` as plain JSON:

```jsonc
{
  "ext.pi-skills": {
    // Optional. What each /skill:<name> token and T3 Code chip becomes. Must contain {path}, the skill file's path, and can contain {command}, which becomes /skill:<name>; both may repeat, and everything else is literal. Up to 512 Unicode code points. Default: "[{command}](<{path}>)".
    "expansionFormat": "[{command}](<{path}>)"
  }
}
```

In the default format, the angle brackets keep paths with spaces or parentheses inside the Markdown link; paths that contain `<`, `>`, or a line break don't make a valid link. When a settings file is unreadable or larger than 1 MiB, or its `ext.pi-skills` section is invalid or has an unknown field, pi-skills shows a warning naming the file and ignores that section.

## Side effects

Only prompt text changes, and Pi saves the changed prompt in its normal session storage. When a T3 Code prompt contains a `<skill>` block, the extension reads the skill files of the prompt's chips to recognise the blocks. It writes no files and makes no network requests. It wraps Pi's editor, which empties the prompt history (see **Up** in [Controls](#controls)).

## Docs

- [Test coverage](docs/testing.md): invariants and the offline terminal checks.
- [T3 hook fixture provenance](docs/adr/0001-t3-hook-fixture-provenance.md): the T3 Code commit and licence of the copied hook.
