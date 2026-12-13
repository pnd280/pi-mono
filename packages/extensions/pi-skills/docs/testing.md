# Skill-reference test coverage for maintainers

[Package](../README.md)

[The host test](../src/index.test.ts) sends prompts through a real SDK session, with a [copy of T3 Code's hook](#t3-hook-fixture-provenance) for skill chips. Pi owns skill-file discovery, content loading, undo, persistence, queueing, and fuzzy scoring.

## Must not regress

- **Critical, e2e:** A project `expansionFormat` overrides the global one only when Pi trusts the project.
- **High, e2e:** With skill commands on and a format that starts with `{command}`, typed and already-formatted `/skill:<name>` references reach the provider as the formatted reference with a leading space, and the skill body never enters provider context.
- **High, e2e:** With `T3_PI_MCP_EXTENSION_PATH` set and T3 Code's hook loaded before or after this extension, a `$<name>` chip reaches the provider as the formatted reference, and neither the provider request nor the saved session contains T3 Code's `<skill` block. User text that resembles a skill block before T3 Code's blocks survives.

## Not tested

- Other formats, chip matching outside the invariants above, inactivity without `T3_PI_MCP_EXTENSION_PATH`, prompt-template interaction, completion routing, and reload behaviour are below the severity bar. Use the manual checks.

## Manual checks

For changes to completion, formats, or host integration, launch an isolated offline Pi session from the repository root:

```sh
vpr 'pi-skills#validate:terminal' regular
```

Use `fullscreen` instead of `regular` to check the fullscreen TUI, and add `--reuse <fixture-directory>` after the mode to reopen a kept fixture.

Setup: the launcher provides `review` and `release` skills and `sample.txt`. Submissions are written to `work/inputs.jsonl` in the printed fixture directory, without model requests. The fixture is kept after exit.

### Completion

| Do                                                                                  | Expect                                                           |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Type `Use /`, then `re`. Do the same on a later line.                               | The picker opens at `/` with skills only, and `re` filters them. |
| Type `/` at the start of the prompt.                                                | Pi's slash-command picker opens, with non-skill commands too.    |
| Type `and/or`, and type `Use /` followed by a space. Also delete the `/`.           | No picker stays open, and no file list appears.                  |
| Type `Use /usr/lo`, then press **Tab**.                                             | The skill picker closes, and **Tab** completes the path.         |
| Press **Tab** after `Use /skill:re`, and on a later line starting with `/skill:re`. | Both complete to a skill.                                        |
| Put the cursor after `re` in `/skill:reBAD rest` and accept.                        | `reBAD` is replaced; `rest` stays.                               |
| Accept `Use /re` and `/skill:re` with **Enter** and with **Tab**.                   | Neither key submits the prompt.                                  |
| Accept `Use /re` with **Alt+Enter**.                                                | The skill is inserted, and no prompt is sent.                    |
| Press **Escape** with the picker open.                                              | The picker closes.                                               |
| Undo an insertion.                                                                  | The insertion is removed.                                        |
| Turn skill commands off in `/settings`, then type `/skill:re`.                      | No skill suggestions appear.                                     |
| Submit `/skill:review` with skill commands off.                                     | Captured input is a link to `skills/review.md`.                  |
| Turn skill commands back on in `/settings`, then complete `/skill:re`.              | Skill suggestions return.                                        |

### Formats, resources, and provider composition

| Do                                                                                                                                                   | Expect                                                                               |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| In the fixture's `agent/settings.json`, set `"ext.pi-skills": {"expansionFormat": "{command} ({path})"}`, run `/reload`, and submit `/skill:review`. | Captured input uses `{command} ({path})` with a leading space and no skill contents. |
| Rename `skills/review.md` to `skills/fresh.md`, change its frontmatter `name` to `fresh`, and run `/reload`.                                         | Completion offers `fresh`.                                                           |
| Submit `/skill:fresh`.                                                                                                                               | Captured input uses the path to `skills/fresh.md`.                                   |
| Complete a file (`./sam`), an attachment (`@sam`), a native command (`/settings`), and the fixture extension (`/fixture`, `#fi`).                    | Each completes as usual outside skill tokens.                                        |

## T3 hook fixture provenance

`t3InputHook` in [the hook fixture](../validation/t3-input-hook.ts) is T3 Code's skill-chip `input` hook, un-escaped from the template string in `packages/provider-pi/src/server/mcpExtensionSource.ts` at [T3 Code commit `8b44f42b14c8e273156474a924ccf29680dd7857`](https://github.com/pingdotgg/t3code/blob/8b44f42b14c8e273156474a924ccf29680dd7857/packages/provider-pi/src/server/mcpExtensionSource.ts). It differs only in formatting, omitted upstream comments, a lint directive, and a TypeScript error expectation. [The suffix reconstruction](../src/t3-suffix.ts) follows the hook line by line. The notice below covers both:

```text
MIT License

Copyright (c) 2026 T3 Tools Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
