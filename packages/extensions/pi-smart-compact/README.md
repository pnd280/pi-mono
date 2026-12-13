# pi-smart-compact

Keep long tasks going before they reach the context limit. pi-smart-compact lets the model check its context usage and compact its own context mid-task, and you can configure a summary model for each conversation model, apply it to `/compact` and automatic compaction, add an instruction file of extra focus, add docs that tell the model when to compact, and report context usage to the model each time it grows by a set number of tokens.

_Compaction_ replaces older conversation history with a summary that a model writes. Pi does the compaction itself. For example, after a large refactor the model can call `compact({ instructions: "Preserve modified files and remaining tests." })` and then carry on.

## Controls

| Control                      | Effect                                                                                                                                                                       |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `context_window` model tool  | Returns Pi's context usage as JSON: `tokens`, `contextWindow`, and `percent`. Codemode scripts can also call it, and receive the usage as an object.                         |
| `compact` model tool         | Asks Pi to compact before the model's next response, and the task then continues. The optional `instructions` add focus to the summary. Only the model can call it directly. |
| `/compact`                   | Pi's command. With `applyToManual`, it uses the summary model of the matching rule.                                                                                          |
| **Escape** during compaction | Cancels the compaction, not the agent run.                                                                                                                                   |

## Usage

pi-smart-compact requires Pi 1.10.0. On another version, `compact` is unavailable and calling it shows why.

### `context_window`

When usage is unknown, `tokens` and `percent` are `null`. When usage is unavailable, the tool returns `Context usage unavailable.`, and a codemode script receives `null`.

### `compact`

1. The model calls `compact`, which only confirms the request. Several calls in one response make one attempt with the last call's instructions.
2. After the response's tool results are saved, and before the next response, Pi compacts with its native summary. The request ignores the automatic threshold and `compaction.enabled`.
3. If the attempt is skipped, cancelled, or fails, a `pi-smart-compact.result` message tells the model what happened. Existing context is kept.
4. The task continues unless the run is aborted. In print mode, Pi waits for the task's final response.

`instructions` add focus to Pi's summaries without replacing their format. Other extensions' `session_before_compact` handlers can still cancel a compaction or supply their own summary; such summaries ignore `rules`. SDK callers must await each manual compaction before starting another.

### Context status

With `statusStep` set, each time usage passes a multiple of the step, the extension adds a message that the model reads before its next response, so it doesn't have to ask:

```text
Context usage: {"tokens":152340,"contextWindow":200000,"percent":76.17}
```

- Usage is checked before each run and after each completed response. A response that passes several multiples adds one status, and usage that moves back and forth across a multiple adds no second one.
- After a compaction, counting starts from zero again. While usage is unknown, such as right after a compaction, no status is added.
- A change of conversation model reports again, once with the previous model's count against the new context window, and once after the new model's first response. A virtual model keeps its count while it routes between models.
- A status never starts a request of its own, and the check before a run doesn't count the prompt that starts it.
- Pi counts the output of `!!` commands as zero tokens, so in a session with such output both the statuses and automatic compaction come late.

### What you see

- With [pi-tool-display](../pi-tool-display/README.md) loaded, `compact` calls show as a "Requested compaction" card with the focus and, when a rule sets `model`, the summary model, and context usage shows as readable totals. Without it, a context status shows as its message text.
- In the interactive terminal, the footer shows `compacted N×`, the number of compactions on the active branch, including those of other extensions.

## Configuration

Without settings, compaction uses the session's current model and Pi's native thinking behaviour, called _native selection_. Put the `ext.pi-smart-compact` key in global `~/.pi/agent/settings.json` (or `$PI_CODING_AGENT_DIR/settings.json`), or in `.pi/settings.json` in the current directory of a [trusted project](https://pi.dev/docs/latest/security#understand-project-trust). A trusted project's fields replace the global fields, including whole lists such as `rules`, and inherit the fields it leaves out. Run `/reload` after you change settings, instruction files, or docs files.

This example shows every field. Remove the comments before you copy it, because Pi reads `settings.json` as plain JSON:

```jsonc
{
  "ext.pi-smart-compact": {
    // Optional. The summary model and thinking level, chosen by conversation model. They always apply to compact; the conversation model never changes. The first matching rule decides. [] in a project turns inherited rules off.
    "rules": [
      // A rule with only "match" keeps native selection for its models and stops later rules.
      { "match": "^local/" },
      {
        // Required. A JavaScript regular expression, tested against the conversation model as provider/id; a virtual model matches its own ID. Unanchored and case-sensitive. "" matches every model.
        "match": "^anthropic/",
        // Optional. A provider/model-id that Pi knows. Default: the conversation model. An unavailable model fails the compaction; there is no fallback.
        "model": "anthropic/claude-haiku-4-5",
        // Optional. off, minimal, low, medium, high, xhigh, or max. Default: the conversation's level, limited to what the summary model supports. An explicit level that the model doesn't support fails the compaction.
        "thinkingLevel": "off"
      }
    ],
    // Optional. Also use the matching rule for /compact, including manual compaction through RPC and the SDK. Default: false.
    "applyToManual": true,
    // Optional. Also use the matching rule for automatic compaction at the threshold or on overflow. Default: false.
    "applyToAuto": true,
    // Optional. A UTF-8 file, up to 1 MiB, of focus for every compaction, whatever the rules say. Its text comes before /compact or tool instructions, and session_before_compact handlers see both. An empty file turns an inherited one off. Default: none.
    "compactionInstructionsFile": "compaction-instructions.txt",
    // Optional. UTF-8 files, up to 1 MiB each, whose trimmed text follows the context_window description, for example when to compact. Default: none.
    "docs": ["context-window.md"],
    // Optional. Report context usage to the model each time it passes a multiple of this many tokens. A whole number of at least 50000. 0 or null turns it off, also for a value inherited from global settings. Default: off.
    "statusStep": 50000
  }
}
```

Relative paths resolve from the directory of the settings file that sets them: the agent directory, or the project's `.pi` directory. `~/` paths also work.

An unreadable or invalid settings file, an unknown key, or a missing instruction or docs file makes `compact` unavailable until you fix it and run `/reload`; the error names the settings file or the setting to check. `context_window` keeps working without docs, Pi's native compaction keeps working, and no context status is added.

## Side effects

- Summaries send conversation history to the conversation or configured summary model, with the usual cost. A configured model gets only its own provider's credentials. Its output limit caps the summary, so pick a model large enough for Pi's requests.
- In an SDK host with its own stream function, a summary under a rule that sets only `thinkingLevel` gets no pre-resolved API key, headers, or environment; the stream function must authenticate the request itself.
- Each default summary saves a `pi-smart-compact.model` entry with the summary model, thinking level, and trigger, which the model never sees. A storage error can save the entry without the compaction, or the reverse.
- Context statuses are saved as `pi-smart-compact.context-usage` messages.
