# pi-agent-summary

It's hard to tell how long an agent run took and which models answered, so pi-agent-summary shows a live timer and output rate while the agent works and saves a summary after each run. The summary lists the models, the output rate, the duration, the commands, and the counters that other extensions add.

When the agent finishes, the transcript shows a summary such as:

```text
• anthropic/claude-opus-5-5:medium (48.2 tok/s) · 1m 23s · ran 4 commands · delegated 3 tasks
```

## Controls

| Control            | Effect                                                                                                                                                                                                                            |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Click a summary    | In fullscreen mode only, expand or collapse that summary to show its local finish time.                                                                                                                                           |
| **Ctrl+O**         | Pi's tool-output shortcut (the default key) also expands or collapses all summaries, in regular and fullscreen modes. With [pi-tool-display](../pi-tool-display/README.md#controls), summaries expand only in its `verbose` mode. |
| `/working-message` | Reorder the live timer and rate among the other working-message contributions, and save the order. Interactive TUI mode only. This extension or another extension that uses the working message registers the command.            |

## Usage

A _run_ lasts from the prompt or extension message that starts the agent, such as a pi-subagents background result, until the agent settles, including retries, follow-ups, and time spent waiting for your input. Cancelled and failed runs get summaries too, so a summary doesn't mean the run succeeded.

- Saved summaries show again when you resume a session with the extension loaded.
- RPC, JSON, and print modes save summaries without the live timer and rate.
- Quitting Pi or switching sessions during a run cancels the run, and the cancelled run gets a summary.
- A run gets no summary when Pi is killed before the run settles, or when Pi loses its terminal and its exit timeout expires first.

pi-agent-summary has no settings of its own. `/working-message` lists the live timer and rate as "Elapsed time" and "Output rate" (saved as `pi-agent-summary.elapsed` and `pi-agent-summary.throughput`) in the top-level `workingMessage.order` setting of Pi's global and trusted project `settings.json`; see [pi-todo configuration](../pi-todo/README.md#configuration).

### What the summary shows

| Segment          | Meaning                                                                                                                                                                                        |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Model prefix     | Each model that answered, with the thinking level Pi requested, in order of first use. Under a virtual model, the physical models it routed to. Responses that ended in an error don't count.  |
| `tok/s`          | Reported output tokens, including reasoning, divided by the response time Pi measured. Tool execution and gaps between responses are excluded; responses without usage or timing are left out. |
| Duration         | The length of the run.                                                                                                                                                                         |
| `ran N commands` | Each `bash` call the agent made, counted once, including failed, cancelled, and blocked calls and calls that an abort skipped. Commands you run yourself with `!` or `!!` are excluded.        |
| Counters         | Segments that other extensions add, such as `delegated 3 tasks`, in order of first use.                                                                                                        |

The rate is an approximate client-side rate, not the provider's generation speed. While a response streams text or tool input, the working message estimates it at four characters per token, such as `160/s`; thinking is excluded, and the estimate falls during pauses. Between responses it shows the run rate so far.

### Counters for extension authors

Emit on Pi's event bus to add 1 to a counter of the active run; workspace packages can import `counterChannel` and the `Counter` type from `pi-agent-summary/counters`:

```ts
pi.events.emit("pi-agent-summary:counter", {
  id: "pi-subagents.delegated",
  verb: "delegated",
  singular: "task",
  plural: "tasks"
});
```

- An emit counts only while a run is active, from pi-agent-summary's `agent_start` handler to its `agent_settled` handler; other emits are dropped.
- Emits with the same `id` share one count, and the labels of the first emit stay.
- `id` has 1 to 64 characters, and `verb`, `singular`, and `plural` have 1 to 32 characters after trimming; other payloads are ignored.
- A run keeps its first 10 counters and ignores new ids after that.

## Side effects

- Appends one `pi-agent-summary.summary` entry per run, hidden from the model. Entries don't start turns.
- Saving in `/working-message` writes the order to the global or trusted project `settings.json` shown in the menu, and keeps other settings.

## Docs

[Test coverage](docs/testing.md) lists the manual TUI checks.
