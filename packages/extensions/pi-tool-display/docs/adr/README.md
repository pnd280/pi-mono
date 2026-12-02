# Tool-display architecture decisions for maintainers

[pi-tool-display](../../README.md) · [Development constraints](../../AGENTS.md)

Each record states one design decision, the problem behind it, and the rules that follow. Read the record for a layer before you change how that layer behaves.

- [Compose with Pi's private hooks and their other owners](0001-compose-with-pi-private-hooks-and-their-other-owners.md): how host hooks keep errors, event delivery, and row teardown correct beside other wrappers.
- [Scope collection to the announced session](0002-scope-collection-to-the-announced-session.md): which session a runtime collects for, and how native shell observation keeps per-call state.
- [Keep saved records and patches faithful to disk](0003-keep-saved-records-and-patches-faithful-to-disk.md): how saved references and nested facts find their calls, and how patches describe the bytes written.
- [Bound diff work on and off the main thread](0004-bound-diff-work-on-and-off-the-main-thread.md): why one patch worker serves every consumer, and how inline comparison stays within its work budget.
