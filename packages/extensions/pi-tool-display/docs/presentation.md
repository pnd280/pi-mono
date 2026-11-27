# Tool card presentation

[pi-tool-display](../README.md) · [Renderer integration](renderers.md) · [Glossary](../GLOSSARY.md)

Cards show tool targets and results in Pi. The [mode overview](../README.md#usage) covers choosing between summary lines, compact cards, and expanded cards.

## Assistant prose

Each visible assistant text block starts with `•`, and continuation rows are indented two columns. This replaces Pi's outer prose padding in every output mode, both while streaming and on replay.

- Markdown, code blocks, links, and registered transformers stay native. Source messages are unchanged.
- User messages and generated diagnostics keep their existing presentation. Collapsed thinking follows the [thinking rules](#thinking).

## Card layout

Cards share one layout: a heading marker, a target line, and a bounded result area.

### Markers

| Element                         | Marker                                                                                                                                                                                                                       |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Collapsed card or group heading | `•`                                                                                                                                                                                                                          |
| Expanded card                   | `▾`                                                                                                                                                                                                                          |
| Pending card or group           | The marker alternates between `muted` and `dim` every 600 ms and stays visible. [Standalone renderers](renderers.md) keep a steady marker. Pending verbs and labels use `warning`, also in group members and progress cards. |
| Summary line                    | `▸` when its run is collapsed, `▾` when it is open. An opened run ends with a `▴ collapse` bar.                                                                                                                              |

### Target paths

Standalone and expanded targets show paths as follows:

- Descendants of Pi's rendering cwd are relative to it, and the cwd itself is `.`.
- Other paths are absolute.
- Resolution is lexical, including home expansion. The filesystem is never inspected and symlinks are not followed.
- Native and selective-read targets first apply Pi's Unicode-space normalisation, consistently across headings, grouping, and summary identities. Custom paths skip this normalisation.
- Path display leaves parameters, retained output, generic arguments, literal scopes, and filters unchanged.

### Wrapping

- Targets wrap beneath themselves in the normal foreground. Ranges and annotations use `dim`.
- A literal line break in a path becomes a separate indented row.
- Wrapping prefers path separators, and keeps a range and annotations, such as a read selection, beside the filename when they fit. Nested-instruction notices and skill listings wrap their paths the same way.
- With at least four target columns, target wrapping has no row limit. A collapsed target over the [formatting limit](#resource-limits) keeps its start and end around `…`.
- Other collapsed summaries, commands, and narrower targets show up to three detail rows, with truncation hints. A hint never replaces a single row: when only one more row remains, it shows. A long invocation may put its action on its own row.
- Groups apply these rules to each member. Diagnostics and images stay visible.

Expansion removes the [compact heading preview limits](#resource-limits). Progress prompts stay bounded after expansion. Parameters hidden by [`showParameters`](../README.md#configuration) stay hidden.

### Results

When validated result metadata allows it, successful text can be replaced with a compact summary. Otherwise, cards show a bounded preview, grouped or standalone.

| When you…                     | Read                                      |
| ----------------------------- | ----------------------------------------- |
| Inspect todo summaries        | [Todo cards](tools.md#todo)               |
| Inspect MCP script summaries  | [MCP adapter cards](tools.md#mcp-adapter) |
| Inspect any other tool's card | [Supported tool cards](tools.md)          |

| Call                                 | Collapsed result                            |
| ------------------------------------ | ------------------------------------------- |
| Observed shell                       | Preview, with status and duration beside it |
| Successful read                      | Hidden until expansion                      |
| Edit or write                        | Diff                                        |
| Non-progress failure or cancellation | Output stays visible                        |
| Notices and images                   | Stay visible                                |

Shell status, operation rows, script times, nested calls, and progress cards use one duration format: milliseconds below one second, tenths of a second below one minute, then minutes and seconds, such as `1m 5s`, with hours for durations of an hour or more. A running progress timer counts whole seconds.

Preview rules:

- Consecutive text blocks in one result share a single preview, so output split across blocks shows one omission.
- Ordinary output previews keep the first and last rows. Previews preserve whole graphemes. Shell output keeps its colours and text styles; other results drop source styling. Exceeding the [formatting limits](#resource-limits) adds `… more output`.
- Progress result previews follow the [subagent preview rules](tools.md#results-and-expansion).
- Shell cards drop trailing blank output rows. Internal blank lines and stored output are unchanged.
- Expansion shows summaries and retained output, within the live and saved retention limits.

## Groups

An [exploration group](../GLOSSARY.md#transcript-structure) collects adjacent read, search, or listing calls in the same scope under one heading.

- Calls group by scope and custom title, in source order, including repeated reads.
- A change of scope or title starts a new group, even when returning to an earlier directory.
- A single call stays standalone. Adapters may give one literal-filter scope a [custom title](renderers.md#exploration-scopes).

### Matching scopes

Adapters supply scopes under the [exploration scope contract](renderers.md#exploration-scopes). Scopes match the same way live and on replay:

- Native reads use the parent directory. Native searches and listings use the supplied directory, defaulting to `.`. Paths are compared lexically against the session cwd, using the [target path rules](#target-paths).
- Literal filters match exactly and never match a directory.

### Headings and members

| Scope kind | Headings                             |
| ---------- | ------------------------------------ |
| Directory  | "Exploring" or "Explored" `<path>`   |
| Filter     | "Filtering" or "Filtered" `<filter>` |

Headings show the action and scope; member rows carry call and operation counts. Scope-kind nouns such as `directory` are omitted.

- Collapsed directory members keep their ranges, and use paths relative to the group (absolute outside it).
- Filter members omit the repeated filter.
- Expanded and standalone cards follow the [target rules](#target-paths) and keep filters.
- Known queued and executing members show `queued` or `running` in `dim`. Streaming arguments does not imply execution.

### What separates groups

Groups split at these boundaries:

- Visible assistant content and diagnostics split groups. Assistant content separates its message's tools even when it arrives later.
- Cache-miss, cache-warming, and dropped-thinking notices split groups.
- Compaction summaries and compaction notices split groups.
- Custom entries and non-exploration tools split groups.
- Public extension notifications (`ctx.ui.notify`) of any severity split groups when Pi inserts a visible component.

Edge cases: groups continue across hidden content, no-op notifications, and Pi's thinking-toggle status messages.

Groups appear in `compact` and `verbose` modes. In [summary mode](#summary-mode), their members are counted within their run.

### Notices and images

Notices, images, and failure diagnostics stay beneath their call. Notices follow the result output. Native image previews align with the card body, continue the collapsed group guide, and shrink to fit the remaining width. Images stay inline and have no click action:

```text
• Explored .
  ├ Read screenshot.png
  │   [Image: image/png]
  └ Read renderers.ts
```

## Summary mode

In [summary mode](../README.md#usage), each ended run becomes one line, placed in its first call's Pi row. The [files that the run changed](#changed-files) show below the line. `compact` and `verbose` modes keep groups and cards unchanged.

```text
▸ Read 4 files · 2 searches · edited 2 files · ran 3 commands (1 failed) · created 1 file   14 calls
  ├ M src/run-summary.ts             +18 -4
  ├ M src/rendering/summary-line.ts  +44 -11  3 edits
  └ A docs/changed-files.md          +64
```

### What a run is

A [run](../GLOSSARY.md#transcript-structure) is the longest sequence of this extension's calls between visible non-thinking boundaries.

- Assistant prose or diagnostics split runs.
- An unrelated visible message, notice, or custom entry splits a run.
- A call that uses its original renderer splits a run.

Visible thinking separates exploration groups, but never splits or ends a run. A single call is a run of one. Exploration groups are counted inside their run.

### Notices and todo calls in runs

[Nested-instruction notices and skill listings](tools.md#nested-instructions) join the preceding run without splitting or ending it, but they still separate groups. They hide with the run, and return to their original positions when it opens. A notice or listing with no preceding run stays standalone.

Todo calls stay in their run but add no items to the line, including incompatible calls shown with generic fallback. The run's call count includes them. A run of only todo calls, with no counted notices or listings, shows no line.

### When a run collapses

A run collapses only when both are true:

1. No member is streaming, queued, or executing.
2. A non-thinking boundary or the agent's end prevents more calls from joining.

The agent's end is not a permanent cut. If the next turn starts from a hidden message and calls a tool before any visible boundary, that call joins the collapsed run, which shows compact cards again until it next collapses.

History is always ended. Until a run collapses, it shows compact cards, so its line only ever describes finished calls. Clicking a card before the run ends keeps the run open afterwards, as if you had clicked its line.

Summary lines [need fullscreen mode](../README.md#mouse-and-terminal-modes) and never rewrite rows already in terminal scrollback. Switching Pi's TUI mode re-renders the transcript.

### Counting

Each category counts identities separately and keeps their latest outcomes.

#### Identity

- Files and directories count once per category, by lexically resolved path using [target normalisation](#target-paths).
- Other calls count once each, so a command run twice counts twice.
- A file that is read and then edited counts in both categories.
- A write that observably created a file counts as created. Modifications, and writes with no recorded change, count as edited.

#### Latest outcomes

- Only the latest outcome per file or directory counts; a later successful edit clears an earlier failed one.
- Items with unresolved calls append `(n failed)` or `(n cancelled)`, and unknown historical outcomes append `(n unavailable)`.

#### Categories

- Built-in categories cover creations, edits, shell commands, MCP calls, searches, listings, reads, and unmatched tool names. The current labels are in [summary wording](../src/run-summary.ts).
- Pi's built-in [codemode](tools.md#codemode) and [tool search](tools.md#tool-search), [pi-subagents](tools.md#subagents-in-summary-lines), and [instruction notices and skill listings](tools.md#nested-instructions) count as their sections in supported tool cards describe. Instruction and skill counts stay separate from tool outcomes and file-read counts.

#### Order and wording

- Items appear in the order of their category's first call, notice, or listing. Failures never reorder them.
- The first item starts with a capital letter, unless it begins with a tool name, which keeps its case.
- Adapter-declared count labels become single-line terminal-safe text, without changing category identities or counts.

### Line layout

- The line is a bar. Every row fills the full width with `toolPendingBg`.
- The first row starts with a `▸` marker in `muted`. Wrapped rows are indented two columns, aligned with the first item.
- Wrapping happens only between items, with no row limit. An item wider than the line is truncated.
- The run's call count, such as `11 calls`, sits at the right of the last row in `dim`. When it does not fit after the last item, it gets a row of its own.
- A leading verb uses `accent` (bold for the first item), counts use `text`, other words use `muted`, and separators use `dim`. Failed and cancelled counts use `error`; unavailable counts use `muted`.
- Calls with images, and failed or cancelled calls, add to the counts; their images and diagnostic text stay hidden. Error text appears only in opened runs.

### Changed files

A closed summary line lists the files that the run created or edited, one row for each file, so that you can see what changed without opening the run. An opened run shows only its line, because its cards name the files.

#### Which files show

- A file gets a row when a call counts it as [created or edited](#identity) by its path, including the nested `edit` and `write` calls of a [codemode](tools.md#codemode) script. Files that a shell command, another nested call, or another tool changed get no row.
- Each file shows once, by lexically resolved path, in the order of its first change in the run. A file that is created and then edited is one row.
- At most eight rows show. A run that changed more files shows seven of them, and a last row counts the rest, such as `… 4 more changed files`.

#### What a row shows

- The marker is `A` in `success` for a file that the run created, and `M` in `warning` for any other file.
- The path follows the [target path rules](#target-paths), with the directory in `muted` and the file name in bold `text`.
- Line counts follow the path: `+n` in `toolDiffAdded`, then `-n` in `toolDiffRemoved` when lines were removed. They are the sum over the run's successful calls on the file, so repeated edits of the same lines count each time.
- A file has no line counts when any of its successful calls lacks a readable patch, as for a write with no recorded change or an [unavailable patch](#unavailable-patches).
- A file whose latest call failed shows `✗` and `failed` in `error`, and a cancelled one shows `⊘` and `cancelled`. An unknown historical outcome shows the marker and `unavailable` in `muted`. Line counts from earlier successful calls stay.
- A file with more than one successful call shows their number in `dim`, such as `3 edits`.

#### Row layout

- Rows sit below the bar on the transcript background, joined by tree guides in `dim`.
- The text after the paths starts in one column.
- A path that is too wide loses leading directories behind `…/`. A file name that is still too wide is cut at its end.
- On a narrow terminal, paths keep at least half of the row, and the text after them is cut first.
- A click on a row opens the run, as a click on the line does.

### Opening and closing a run

Use fullscreen summary mode with an ended run.

| Do                                                    | Expect                                                                                                                                 |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Left-click the summary line.                          | The run opens as compact cards.                                                                                                        |
| Click a group or card in the opened run.              | It responds as the [controls](../README.md#controls) describe: most expand or collapse; subagent and job cards open their task or job. |
| Click the run's summary line or its `▴ collapse` bar. | The summary line returns; individual cards keep their expansion state.                                                                 |

An opened, ended run keeps its summary line as a header above its first card, with the `▾` marker. A `▴ collapse` bar follows its last card, or its trailing instruction notice or skill listing, including any images. The end bar uses the same `toolPendingBg` surface, with the marker in `muted` and the label in `dim`. One blank row separates the content from each bar. Only the bar rows collapse the run.

Single-card runs have both bars too. Runs whose line would be empty, such as todo-only runs without counted notices or listings, have no collapse controls. Any mode change, including a TUI mode switch, closes opened runs.

## Thinking

With collapsed thinking (default **Ctrl+T**), a placeholder is hidden once all of its consecutive thinking blocks have finished. This happens even while the assistant message is still streaming text or tool calls.

- Pi keeps its thinking indicator while a hidden block is active, unless an extension sets the indicator label to blank.
- Message completion also hides any remaining collapsed placeholders, including in history.
- Revealing thinking restores its rows and group boundaries, without changing which calls a run holds, whether it has ended, or which runs you opened.
- A sequence of tools, then thinking, then more tools stays compact until a non-thinking boundary or the agent's end, whether thinking is visible or not.
- Assistant text and diagnostics stay. Recorded messages never change.

## Outcomes

Pending covers argument streaming, queueing, and execution. It is not proof that a call ran or changed anything. Adapter outcomes need completed results. A successful progress call without an adapter-reported status shows `completed`.

Failed, cancelled, and unknown-history headings keep the action name: `Write failed`, `Edit cancelled`, `Read outcome unavailable`.

- Groups count failures, cancellations, and unavailable outcomes, but not pending calls. [Summary lines](#counting) count only the latest outcome per identity.
- Members name their outcomes. Counts sit beside the group's action or custom title, and wrap rather than truncate at narrow widths. Scopes wrap beneath when needed.

### Cancellation

- The CLI records cancellation for an unsuccessful result that arrives after a live abort. Earlier failures and successful results keep their outcomes.
- Cancellation and failure follow the [outcome precedence](renderers.md#outcomes).
- After the CLI confirms cancellation, compact native cards can hide Pi's exact cancellation message. They keep process output and other diagnostics, and expansion restores the full diagnostics. Without confirmation, output that only resembles the message stays visible.

## Notices and colours

Severity changes styling, never visibility. Compact groups keep informational notices.

| Kind                                     | Style     |
| ---------------------------------------- | --------- |
| Failures and diagnostic bodies           | `error`   |
| Cancellations and actionable limitations | `warning` |
| Unavailable historical facts             | `muted`   |

Headings, group badges, and summary counts name failed and cancelled outcomes in `error`. Status details use `warning` for a cancellation, for example a shell's `Cancelled` row, a progress status, or a nested call.

Live and saved previews distinguish generated omissions from identical process text, which keeps ordinary styling. Generic output is never searched for extension phrases. See [recognise tool contracts](adapters.md#recognise-tool-contracts).

## Diff viewer

Edit and write cards show retained patches below their headings.

### Layout

- The diff is a full-width panel below the heading, with no tree connector. The `toolPendingBg` surface covers context rows, gaps, and separators. Panels wider than two columns have one column of padding on each side.
- The top strip carries counts and warnings. With multiple hunks, its first row also shows the first hunk's position when both fit. Caller text takes priority.
- A strip precedes each later hunk, with its number and, when space permits, its start line.
- The bottom strip carries the omission hint, failure text, notices, and operation row. Nested calls and images follow the complete panel.
- Mixed patches use side-by-side columns when there is room. Narrow or one-sided patches use unified rows.
- Writes omit one-sided counts; edits keep them.
- Compact previews prioritise changed code and nearby context, and mark omitted excerpts and hunks.
- Pi's expansion reveals all retained hunks with full wrapping. There are no per-hunk controls.
- Strips, added rows, and removed rows tint the surface toward `toolDiffContext`, `toolDiffAdded`, and `toolDiffRemoved`. Added-row tints are independent of `toolSuccessBg`. Contrast depends on the supplied colours and the terminal's colour mode. Inline changes use `selectedBg`. A changed row's background also covers its padding column.

### Unavailable patches

- Only retained context is shown; current files are never read.
- Invalid, incomplete, multi-file, or oversized patches show an unavailable notice. When no usable patch remains, published output stays visible next to the notice, as a compact preview or as expanded retained content.
- A valid observed patch stays available when result middleware supplies an invalid replacement.
- Valid patches suppress observation-limit warnings, including in history. See [limits](#resource-limits).

## Saved-output previews

Expanding a completed shell card loads a preview of Pi's temporary output file: at most 256 KiB, the first and last 128 KiB of a larger file, and at most 4,000 lines after that.

### Output paths

- A result that Pi saved with an output path supplies the path, including a shell call that exited with a nonzero code.
- When the shell throws, as on an abort, a timeout, or a missing exit code, Pi's result keeps no path. The card then uses the path that the extension observed while the call ran.
- When Pi reports that it could not save the output, the card drops any path observed earlier and shows no preview. A thrown result carries no such report. If saving failed before the throw and no progress update reported it, the card keeps the observed path.
- Observed paths stay in memory only. They survive a rebuilt transcript, but not `/reload`, a session change, or exit. After that, such a call shows no preview.

### Reading

- Expanding a completed shell card reads the file in the background. An expanded running card reads it when the call completes. Collapsed cards never read it.
- On failure, Pi's published result stays beside the preview. A missing, unreadable, changing, or non-regular file keeps the output, with a limitation notice.
- The session keeps the 8 most recently used previews, including failed reads, until `/reload` or a session change. Expanding the card again reuses its preview.
- When a ninth preview loads, the oldest one is dropped. Its card shows Pi's published output until you collapse and expand it again.
- When a call's saved-output path changes, its card drops the old preview.
- A read that finishes after its path changed, after its preview was dropped, or after `/reload` or a session change never shows its preview.

### Retrying

Use fullscreen mode for card clicks, or Pi's expansion key (default **Ctrl+O**) in either terminal mode.

| Do                                                              | Expect                                                 |
| --------------------------------------------------------------- | ------------------------------------------------------ |
| Collapse and expand after the loading-limit notice appears.     | A free read slot starts a retry and clears the notice. |
| Repair an unreadable file, run `/reload`, then expand the card. | The file is read again.                                |
| Toggle expansion without reloading a cached failure.            | The cached failure is reused.                          |

## Resource limits

Limits affect display only, never execution or Pi's saved arguments and results.

### What is kept

- Collapsed output previews follow the [preview rules](#results). Source-code previews keep the first rows. Nested-call lists keep the latest calls.
- Collapsed output previews format at most 16,384 characters. Longer output shows rows from its first and last 8,192 characters around `… more output`.
- Compact headings format at most 16,384 characters of invocation text, such as commands, values, parameters, and source code. Longer text ends with a `… more details` hint.
- A collapsed target keeps at most 16,384 characters, including its range and annotations, which keep at most 4,096 characters each. A longer part keeps its start and end around `…`.
- Expansion restores only what Pi retained or what the bounded observation captured. Live shell output keeps up to 1 MiB; beyond that, the first and last 50 lines and the current line, each cut to 10,280 bytes.
- Exceeded limits make a patch unavailable; they never make an edit or write unsuccessful.
- A saved call fact that exceeds the [record size limit](recording.md#record-size-limits) is not saved and cannot be replayed.

### How work is bounded

- Oversized highlighting falls back to readable unstyled text.
- Compact invocation values, patterns, source-code previews, and progress result previews are bounded before terminal normalisation.
- Generic parameter previews bound JSON serialisation by text size, values visited, and nesting depth. An incomplete preview shows a "more details" notice. Expansion serialises all retained arguments.

Change observation and patch limits are under [record size limits](recording.md#record-size-limits). Renderer authors can find the current budgets and argument sources in [renderer integration](renderers.md#display-budgets).
