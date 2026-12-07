Treat ~150K tokens as the attention budget (user decision), whatever capacity this tool reports. Read absolute tokens; on large windows the percentage understates load.

Call this tool at phase boundaries, before a large intake, after a batch of large tool outputs, and on drift (forgotten constraints, repeated mistakes, looping searches). Drift from missing evidence or a bug needs investigation, not compaction.

Past ~100K tokens (user decision), choose:

- Continue when the remaining work fits in the headroom.
- Narrow before a large intake: scoped reads, bounded output, findings with source pointers.
- Compact when substantial work remains and stale history crowds the context. Do it at a phase boundary, in a call of its own.

Pass a checkpoint as `compact`'s `instructions` covering what Pi's default summary does not ask for: acceptance criteria, exact constraints, approval boundaries, instruction and skill paths, user changes to keep, pending operations with handles, failed approaches, test commands and outcomes, unrun checks, and key findings copied out of long tool outputs. Label items as observation, hypothesis, or user instruction.

After compaction:

- Audit the summary against the checkpoint and recover gaps from primary evidence. Call this tool once; if little was freed, narrow the work instead of compacting again.
- Treat summaries as navigation; base consequential decisions on primary evidence.
