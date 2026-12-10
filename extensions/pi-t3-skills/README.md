# pi-t3-skills

[T3 Code](https://github.com/pingdotgg/t3code) sends a skill chip to Pi as `$<name>` text, and its Pi integration then pastes the skill's contents into the prompt. With this extension, each chip becomes a link to the skill's file, in a format that you can configure, and the skill contents aren't added.

For a skill registered at `/skills/review/SKILL.md`, this prompt from T3 Code:

```text
Use $review on the parser
```

reaches the model as:

```text
Use [/skill:review](</skills/review/SKILL.md>) on the parser
```

## Usage

Install the extension in the Pi that T3 Code starts. It works only in Pi sessions where T3 Code sets the `T3_PI_MCP_EXTENSION_PATH` environment variable ([activation](docs/rules.md#activation)). In other Pi sessions, `$<name>` stays as you typed it.

Pick skills with T3 Code's composer as usual; skills picked from its `$` or `/` menu become `$<name>` chips. Every chip that matches a registered skill becomes a reference ([matching](docs/rules.md#matching)), and T3 Code's `<skill>` blocks with the skill contents are removed. The reference stays plain prompt text, so the model isn't guaranteed to read the file.

Pi still pastes the skill contents when a typed `/skill:<name>` starts the prompt. Install [pi-skills](../pi-skills/README.md) to use file links for those tokens.

## Configuration

Put the `ext.pi-t3-skills` key in Pi's global `~/.pi/agent/settings.json` (or `$PI_CODING_AGENT_DIR/settings.json`), or in `.pi/settings.json` in the current directory of a [trusted project](https://pi.dev/docs/latest/security#understand-project-trust). A trusted project's format overrides the global one. Settings load on session start, so run `/reload` after you edit them.

This example shows every field. Remove the comments before you copy it, because Pi reads `settings.json` as plain JSON:

```jsonc
{
  "ext.pi-t3-skills": {
    // Optional. What each chip becomes. Default: "[{command}](<{path}>)". Must contain {path}, the skill file's path. Can contain {command}, which becomes /skill:<name>. Up to 512 Unicode code points. An invalid format is ignored.
    "expansionFormat": "[{command}](<{path}>)"
  }
}
```

## Side effects

- Only prompt text changes. Pi saves the changed prompt in its normal session storage.
- When a prompt contains a `<skill>` block, the extension reads the skill files of the prompt's chips, to recognise the blocks that T3 Code added.
- The extension writes no files and makes no network requests.

## Docs

- [Matching](docs/rules.md#matching): why a chip did or did not change, and `/skill:<name>` interaction.
- [Skill blocks](docs/rules.md#skill-blocks): why pasted skill contents can remain in a prompt.
- [Activation](docs/rules.md#activation): when the extension is active.
- [Use with pi-skills](docs/rules.md#use-with-pi-skills): running alongside pi-skills.
- [Expansion format](docs/rules.md#expansion-format): format rules, limits, and settings locations.
- [Test coverage](docs/testing.md): invariants and test placement.
- [Pi compatibility](docs/pi-compatibility.md): host contracts to verify when upgrading Pi.
