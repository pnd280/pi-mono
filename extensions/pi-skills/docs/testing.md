# Skill-reference test coverage for maintainers

[Package](../README.md) · [Testing policy](../../../../docs/agents/testing.md#coverage)

[The host test](../src/index.test.ts) sends prompts through a real SDK session. [@pi-mono/libs](../../../libs/docs/testing.md) owns the trust policy of the format setting, and Pi owns skill-file discovery, content loading, undo, persistence, queueing, and fuzzy scoring.

## Must not regress

- **High, e2e:** With skill commands on and a format that starts with `{command}`, typed and already-formatted `/skill:<name>` references reach the provider as the formatted reference with a leading space, and the skill body never enters provider context.

## Not tested

- Other formats, prompt-template interaction, completion routing, and reload behaviour are editor conveniences below the severity bar. Use the manual checks.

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
