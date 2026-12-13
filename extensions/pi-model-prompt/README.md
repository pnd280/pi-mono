# pi-model-prompt

Pi appends the same system instructions for every model, even when models need different guidance. pi-model-prompt adds each model's own prompt files after Pi's append text, chosen by rules that match the model ID.

With the configuration below, Claude models get `~/.pi/agent/prompts/ant.md` and Codex GPT models get `~/prompts/gpt.md`, after the text of `APPEND_SYSTEM.md` or `--append-system-prompt`.

## Usage

1. Write prompt files anywhere.
2. List them for each model in the [settings](#configuration).
3. Switch models as usual. The matching files apply from the next prompt.

### Matching

- Rules are tested against `provider/modelId` of the model the run uses, after other extensions such as pi-profiles finish a model switch.
- The first matching rule that sets `append` wins. Matching rules without `append` don't stop later rules.
- An empty `append` list adds nothing, but it still wins, so later rules aren't tried.
- With no matching rule, pi-model-prompt adds nothing.
- Under a [virtual model](https://pi.dev/docs/latest/virtual-models), rules match the virtual model's own ID, such as `router/auto`, because the files are chosen once per run, before routing. Its files reach every request of the run, whichever physical model answers.

### Prompt order

- The files' contents follow Pi's append text and the changes that earlier extensions made to it, joined in list order with a blank line. Empty files add nothing.
- The text comes before the text of [pi-profiles](../pi-profiles/README.md), whatever the load order.
- A complete system-prompt replacement from another extension takes precedence, and the files reach the model only if that replacement includes them.

To give each model its own instructions instead of a shared `APPEND_SYSTEM.md`, move the shared text into a prompt file such as `~/.pi/agent/prompts/shared.md`, delete `APPEND_SYSTEM.md`, and list `"prompts/shared.md"` in each rule that needs it. A last rule `{ "match": ".", "append": ["prompts/shared.md"] }` covers the remaining models. A trusted project's `.pi/APPEND_SYSTEM.md`, `--append-system-prompt` text, and earlier extensions' append text still apply to every model.

## Configuration

Put the `ext.pi-model-prompt` section in Pi's global `~/.pi/agent/settings.json` (or `$PI_CODING_AGENT_DIR/settings.json`). pi-model-prompt reads only the global settings and ignores project settings, so project trust doesn't affect the listed files. Run `/reload` after you edit settings or a prompt file. An SDK host that sets a custom agent directory must also set `PI_CODING_AGENT_DIR` to it.

This example shows every field. Remove the comments before you copy it, because Pi reads `settings.json` as plain JSON:

```jsonc
{
  "ext.pi-model-prompt": {
    // Optional. Up to 100 rules. The first matching rule that sets "append" wins. Omit it, or leave it empty, to keep Pi's append text unchanged.
    "rules": [
      {
        // Required. A JavaScript regular expression, 1 to 512 characters, tested against provider/modelId. The match is unanchored and case-sensitive; add ^ or $ as needed.
        "match": "claude",
        // Optional. Up to 32 file paths, each 1 to 4096 characters, added in list order. A relative path resolves against the settings file's directory; ~, ~/ and, on Windows, ~\ expand to the home directory. Omit it to let later rules match. An empty list adds nothing and stops later rules.
        "append": ["prompts/ant.md"]
      },
      {
        "match": "^openai-codex/gpt-",
        "append": ["~/prompts/gpt.md"]
      }
    ]
  }
}
```

pi-model-prompt warns at session start and `/reload`; modes with a UI show notifications, and print and JSON modes write to stderr.

| Problem                                                                                       | Result                                                                              |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Invalid rule or regular expression, including an unknown field in a rule                      | That rule is skipped.                                                               |
| Invalid section, including an unknown field, or an unreadable `settings.json`                 | All rules are disabled, and the warning names the file.                             |
| A listed file is missing, unreadable, not a regular file, invalid UTF-8, or larger than 1 MiB | A matching rule that lists it adds none of its files, and later rules aren't tried. |

## Side effects

- pi-model-prompt adds only to the append section of the system prompt, and Pi records the change in the session transcript.
- Switching models mid-conversation changes the prompt, so prompt-cache reuse depends on the provider.

## Docs

[Test coverage](docs/testing.md) lists the invariants.
