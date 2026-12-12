# Keep saved records and patches faithful to disk

[pi-tool-display](../../README.md)

## Context

Saved call entries outlive the process: forks, copies, compaction, and later sessions replay them. Transcript call IDs can contain `/`, which Pi also uses to join a nested call's ID to its caller's. Node replaces unpaired UTF-16 surrogates when it writes UTF-8, so a tool's string can differ from the bytes on disk.

## Decision

- Every saved reference in `src/contracts.ts` keeps `messageTimestamp` and `contentIndex` beside `toolCallId`, so calls stay locatable in the tail that compaction retains.
- `DisplaySession.beginNestedObservation` tries slash-delimited prefixes of a nested ID from longest to shortest, selecting the most specific caller at any depth.
- Captured write content and created-file patches use `toWellFormed()`, and a native edit patch is reused only when `isWellFormed()`, so saved source and patches describe the bytes written.

## Consequences

Changing how a reference locates its call breaks replay of existing sessions, so the reference fields are fixed. A native patch with lone surrogates is replaced by an observed one.
