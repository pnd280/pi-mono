# Skill-reference test coverage for maintainers

[Package](../README.md) · [Testing policy](../../../../docs/agents/testing.md#coverage)

This package tests skill-reference expansion and completion routing in the real editor; [@pi-mono/libs](../../../libs/docs/testing.md) owns the trust and validation policy of the format setting, [@pi-mono/utils](../../../utils/docs/testing.md) owns the edge cases of the shared skill-reference expansion, and Pi owns skill-file discovery, content loading, undo, persistence, queueing, and fuzzy scoring.

## Must not regress

- **High, e2e:** Leading registered skill references returned by the input hook do not trigger Pi's native skill-content insertion under its literal-space command parsing, including existing references and custom formats starting with `{command}`.
- **High, e2e:** Leading generated and already-rendered skill references stay literal through Pi's prompt-template processing, while ordinary template invocations still expand, including when their argument starts with a registered skill path followed by more path characters.
- **High, e2e:** Pressing **Enter** to accept a skill suggestion from this extension, including one for a leading `/skill:<prefix>` token, in the real editor inserts the completion without submitting the prompt.
- **High, unit:** Completion items borrowed from another provider are accepted by that provider even when their text matches a skill suggestion.
- **High, e2e:** After `/reload`, input expansion uses the updated format and currently registered skill paths, and completion offers newly registered skills rather than removed ones.

## Not tested

- Matching and replacement cases outside the invariants above, cursor eligibility, per-request suggestion membership, asynchronous suggestion timing, and **Tab** routing details are below the severity bar. Use the manual checks.
- Opening the picker after a typed `/`, closing it when its token ends, and the fingerprint gate of the editor wrapper are below the severity bar: on a failure, the picker doesn't open and no text changes. Use the manual checks, and the workspace fingerprint check for the hashes.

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
