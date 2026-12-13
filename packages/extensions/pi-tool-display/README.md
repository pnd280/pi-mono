# pi-tool-display

Long agent runs bury tool results. pi-tool-display replaces Pi's default tool-call output with compact cards, and lets you choose the starting display mode, whether cards show optional parameters, and which renderer each tool uses. Finished runs collapse to one line, above the files that they changed, unless you have opened them:

```text
▸ Read 4 files · 2 searches · edited 2 files · ran 3 commands (1 failed) · created 1 file   14 calls
  ├ M src/run-summary.ts             +18 -4
  ├ M src/rendering/summary-line.ts  +44 -11  3 edits
  └ A docs/changed-files.md          +64
```

Click the line to see the cards again. Cards use the active theme and syntax highlighter, show live shell previews, and show file diffs for edits and writes.

## Controls

The extension registers no commands, CLI flags, model tools, or keybindings, and it leaves the active tools unchanged. It reuses these Pi controls:

| Control                                                                | Effect                                                                                                        |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Pi's expansion key (default **Ctrl+O**)                                | Cycle the display modes: `summary`, `compact`, `verbose`, then back to `summary`.                             |
| Pi's thinking toggle (default **Ctrl+T**)                              | When thinking is collapsed, hide thinking blocks once they finish.                                            |
| `pi --verbose`                                                         | Start in `verbose` mode instead of the `collapsedMode` setting.                                               |
| Click a card, group, or summary line (fullscreen)                      | Expand it. Click an opened run's summary line, or the `▴ collapse` bar below its cards, to collapse it again. |
| Click a subagent card or background result with a task ID (fullscreen) | Open the task's transcript in fullscreen.                                                                     |
| Click a job card or job result (fullscreen)                            | Open the job.                                                                                                 |

## Usage

The display mode decides how much of each call you see:

| Mode                | What you see                                                                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `summary` (default) | Finished runs collapse to one summary line unless you have opened them. Runs still in progress show compact cards.                                                  |
| `compact`           | One card per call, with a bounded result preview. Successful reads hide their text, and edits and writes show their diff. Related calls share an exploration group. |
| `verbose`           | Every card expanded, plus Pi's startup header and loaded resources.                                                                                                 |

A _run_ is a sequence of this extension's calls between visible non-thinking boundaries, such as assistant prose, an unrelated message or notice, or a tool that keeps its own renderer. Thinking does not end a run. A run collapses once no member is still running and a boundary or the agent's end stops more calls from joining it. Clicking a card while its run is still going keeps the run open afterwards.

An _exploration group_ combines adjacent read, search, and listing calls with the same directory or literal-filter scope under one heading, such as "Explored src/". A change of scope starts a new group.

Diagnostics, notices, and images stay beneath their call on compact cards, even when successful text is hidden. A closed summary hides them too; open the run to inspect them. Assistant prose starts with a `•` marker.

### Summary lines

- Files and directories count once per category by path, with the latest outcome; other calls count once each. Failures add `(n failed)` and cancellations `(n cancelled)`.
- A closed line lists up to eight created (`A`) or edited (`M`) files with their added and removed lines. Files that a shell command or another tool changed get no row.
- Todo calls add nothing to the line, and a run of only todo calls shows no line.
- Nested-instruction notices and skill listings join the preceding run and add counts such as `loaded 1 instruction file`.
- Any mode change closes opened runs.

### Mouse and terminal modes

Summary lines need Pi's fullscreen mode. In regular mode, `summary` renders as `compact`, and **Ctrl+O** toggles between `compact` and `verbose`.

Clicks work only in fullscreen; regular mode leaves mouse input to the terminal. Cards ignore clicks with **Shift**, **Alt**, or **Ctrl** held.

### Supported tools

These tools get dedicated cards:

- Pi's native tools: read, bash, PowerShell, edit, write, grep, find, and ls.
- Pi's built-in codemode, MCP, and tool search. A codemode card lists the calls that its script made; its nested edits and writes count as changed files but show no diff.
- Extensions: [pi-todo](../pi-todo/README.md), [pi-read](../pi-read/README.md) selective reads, [pi-smart-compact](../pi-smart-compact/README.md), and [pi-subagents](../pi-subagents/README.md), including background jobs.
- Session messages: [pi-nested-instructions](../pi-nested-instructions/README.md) notices and skill listings, subagent background results and job results, pi-smart-compact context status, and [pi-profiles](../pi-profiles/README.md) profile change notices, which appear as one-line status rows such as `Profile build → plan`.

A dedicated card replaces any renderer the tool supplies. A card needs the tool registered by the extension it expects, with a compatible schema; a lookalike, or a call whose arguments or result the card cannot read, gets a generic card. Other tools keep their own renderer if they have one, including renderers registered through `registerToolRenderer`, or get a generic card. Calls to tools that are not loaded, such as MCP calls before the server reconnects, get a generic card until the tool registers.

### Limits

- Transcript search cannot find output hidden inside a summary line until you open the run.
- Switching modes does not keep the scroll position.
- Custom cards do not appear in HTML exports.
- MCP resource tools get generic cards.
- Expanding a finished shell card previews at most 256 KiB and 4,000 lines of Pi's saved output file. The session keeps the 8 most recent previews.
- Diffs show only what was retained: files up to 8 MiB, patches up to 128 KiB, and patch generation up to 2,000 changed lines and 50 ms. Beyond that, the card says why the diff is unavailable; the edit or write itself is unaffected.
- Every loaded copy of the extension shares one diff worker and a 64 MiB queue; while the queue is full, new diffs are unavailable.
- Very large changed blocks show without inline highlighting of the changed characters.

### Unavailable Pi contracts

Automatic integration depends on private Pi contracts. When one of them is unavailable, the extension shows a warning and turns off the affected feature:

| Missing contract       | Fallback                                                                                                                                     |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| TUI host hooks         | Tool calls and assistant text keep Pi's own rendering. Message cards stay registered.                                                        |
| Native tool wrapping   | Shell previews, outcomes, and diffs from observation stop.                                                                                   |
| Assistant presentation | Assistant text renders without prose markers, collapsed thinking placeholders stay visible, and thinking ends runs.                          |
| Summary rows           | `summary` renders as `compact`, clicks on subagent and job cards expand them instead of opening the task or job, and modified clicks expand. |
| Mode cycle             | **Ctrl+O** toggles only between collapsed and `verbose`.                                                                                     |

## Configuration

Put the `ext.pi-tool-display` section in Pi's global `~/.pi/agent/settings.json` (or `$PI_CODING_AGENT_DIR/settings.json`), in `.pi/settings.json` in the current directory of a [trusted project](https://pi.dev/docs/latest/security#understand-project-trust), or in both. Trusted project settings merge over global settings key by key. Run `/reload` after you edit settings.

This example shows every field. Remove the comments before you copy it, because Pi reads `settings.json` as plain JSON:

```jsonc
{
  "ext.pi-tool-display": {
    // Optional. The starting mode, also used when a Pi action collapses verbose output. "summary" or "compact". Default: "summary".
    "collapsedMode": "summary",
    // Optional. true shows optional parameters on dedicated cards. Default: false. MCP and generic cards always show arguments.
    "showParameters": false,
    // Optional. The renderer for each exact, registered tool name. Default: "auto" for every tool.
    "rendererOverrides": {
      // "auto" uses automatic selection. In a project file, it also resets an override from global settings.
      "read": "auto",
      // "generic" shows the tool on a generic card and turns off this extension's observation of it.
      "search_docs": "generic",
      // "original" leaves the tool's rendering, grouping, and observation to Pi.
      "bash": "original"
    }
  }
}
```

`rendererOverrides` must use registered tool names. Pi's MCP extension registers MCP tools under sanitised names such as `mcp__exa__web_search_exa`, replacing characters outside `[A-Za-z0-9_]` with `_` and adding a hash suffix to colliding or overlong names. Overrides and `showParameters` do not apply to session-message cards.

An invalid section in any file that applies, even one that a later file overrides, restores original tool rendering and stops native observation; message cards and status rows stay. The warning names the key and the settings file.

Mode changes from **Ctrl+O** survive `/reload` and session switches within the process, without writing settings. New processes start from `collapsedMode` (or `--verbose`).

## Side effects

- The extension wraps Pi's native `bash`, `powershell`, `edit`, and `write` tools to observe shell output, exit codes, and file contents before and after each change. Tool execution and results are unchanged.
- Session history keeps facts that Pi's own entries lack in `pi-tool-display.call` entries outside the model's context, such as cancellations, a failed shell's exit code, and bounded patches. For codemode scripts they keep the paths and line counts of nested edits and writes, without patches. Reopening a session restores these facts without rerunning tools.
- Patches can keep deleted text, so removed lines of overwritten files may remain in session history.
- Warnings appear as Pi notifications in TUI and RPC sessions, and on stderr in print and JSON sessions.

## Docs

- [Test coverage and terminal checks](docs/testing.md): invariants and manual checks, for maintainers.
