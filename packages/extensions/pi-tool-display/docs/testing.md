# Tool-display test coverage for maintainers

[pi-tool-display](../README.md)

## Must not regress

### Settings

- **Critical, e2e:** Untrusted project settings are excluded before validation, so an invalid untrusted section cannot disable display.
- **High, e2e:** An invalid global or trusted project section keeps original renderers and disables native observation, even when a later section overrides it.

### Execution

- **Critical, e2e:** Failures in observation callbacks or entry writes never replace a delegated tool result or error.
- **Critical, e2e:** Borrowed arguments, results, and messages stay unchanged through validation, rendering, and redraw.
- **Critical, e2e:** Terminal controls in skill listings never reach the rendered row.
- **Critical, e2e:** Observed native calls keep their construction settings, such as the shell path and command prefix.
- **Critical, e2e:** Only calls with verified native provenance are observed; a lookalike with a `builtin` source label keeps its own execution and saves no facts. A `generic` override stops observation.
- **High, e2e:** The model sees unchanged tool names and schemas, and no tools are registered.
- **High, e2e:** Missing or non-writable private hooks leave startup usable and no partial hooks installed.
- **High, e2e:** Diff rows in regular mode fit the terminal width.
- **High, e2e:** A shell card keeps the saved-output path from Pi's last progress update when the call throws, such as on a timeout, and drops it after a later save failure.
- **High, e2e:** When message-end middleware renames a call, its card, observation, and saved facts follow the final tool.
- **High, integration:** Concurrent mutation observations attribute each change to its own call; an aborted mutation writes nothing, and a committed write is reported even if a later abort hides the result.
- **High, integration:** Bounded patch requests refuse oversized sources and patches.
- **High, unit:** Patch parsing accepts only one unified patch within its byte bound, and rejects invalid hunk counts and overlapping ranges.

### Saved facts and replay

- **Critical, unit:** `pi-tool-display.call` entries keep only the listed facts and reject patches above the patch limit and records above the record limit, on write and on read.
- **Critical, e2e:** After a fork, a fact saved on another branch, and a reload, replay restores only the selected branch's facts without rerunning tools or rereading mutation targets.
- **High, unit:** A `write` applied although Pi published a failure is saved and replayed as applied, with its observed patch.

### Hooks and disposal

- **Critical, e2e:** A replacement session gets a new collector, and late events or retained callbacks for the replaced one change neither session.
- **High, e2e:** Reload and removal restore only hooks and definitions this extension still owns, and keep wrappers installed later.
- **High, e2e:** A failing row cleanup still restores the other rows and the host hooks, and warns instead of throwing.

## Manual checks

Headless render tests do not establish terminal behaviour. Run the offline fixture after changing clicks, keys, layout, or an adapter. It needs a Unix Bash backend.

1. From the repository root, run `vpr 'pi-tool-display#validate:terminal' regular`, then repeat with `fullscreen` in a fresh fixture. Add `--reuse <fixture directory>` to replay a session; other arguments go to Pi, and `--help` lists the syntax.
2. Work only in the printed fixture directory. Enter a prompt from the table and wait for `Fixture finished: <prompt>`.
3. Exit with **Ctrl+D** in an empty editor.

| Prompt                                               | Look at                                                                                                                     |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `summary` (fullscreen, once per fixture)             | Summary lines and the changed-file row; clicking the line or the `▴ collapse` bar opens and closes the run.                 |
| `explore`, `scopes`, `native-mixed`, `normalization` | Group membership and "Explored" headings, live and after `--reuse`.                                                         |
| `filenames`                                          | Long and Unicode targets wrap without truncation and keep their ranges, at narrow and wide widths.                          |
| `thinking`, `buffered`                               | With **Ctrl+T**, placeholders vanish when thinking ends, and runs and groups keep their members.                            |
| `diff`                                               | The diff panel at unified and side-by-side widths, and the `A`/`M` rows below the summary line.                             |
| `output`                                             | Expanding the shell card loads the saved preview; after moving the file aside and replaying, an unavailable notice appears. |
| `cancel` (press **Esc** while the shell runs)        | The cancellation counts as `(1 cancelled)`.                                                                                 |
| `images`                                             | Images stay beneath their call and fit the width; clicks on them do nothing.                                                |
| `exceptions`                                         | The failure count sits beside "Explored", and the summary shows `(1 failed)` without the image.                             |

In every scenario, check that clicks with **Shift**, **Alt**, or **Ctrl** held do nothing, that **Ctrl+O** cycles `summary`, `compact`, `verbose` in fullscreen and toggles `compact` and `verbose` in regular mode, and that regular mode leaves mouse selection to the terminal.

Adapters for other extensions have no fixture prompt: load the producing extension in a disposable project, make a few calls, and compare live cards with a `--reuse` replay. For subagents, also check that clicking a task or job card in fullscreen opens it.

Known Pi limitations: Pi disables iTerm2 images in fullscreen, and does not update a live image row when finalised-message middleware changes result images.
