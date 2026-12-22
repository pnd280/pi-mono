# [pi-nested-instructions](README.md) development

- Discover once per tool batch at `turn_end`, from tool inputs only. Never replace tools, steer, or read tool results.
- Never change the system prompt text: not every provider accepts a system prompt that changes mid-conversation.
- [Implementation constraints](docs/testing.md#implementation-constraints): before editing skill registration, skill listings, refresh messages, or the ledger.
- [Pi reliance](docs/testing.md#recheck-on-a-pi-upgrade): before editing the instruction filenames, the skill search, or tool path resolution, and on a Pi upgrade.
