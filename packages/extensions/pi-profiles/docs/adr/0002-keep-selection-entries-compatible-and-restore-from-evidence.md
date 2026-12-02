# Keep selection entries compatible and restore from branch evidence

[pi-profiles](../../README.md) · [Profiles across sessions](../sessions.md)

Each switch saves a `pi-profiles.selection` entry in the session, and resume, `/fork`, `/tree`, and `/reload` read it back in the [selection module](../../src/selection.ts). This decision fixes the compatibility of that entry and how restoration tells whether a request followed it.

## Problem

Session files outlive the extension version that wrote them, and an entry that no longer decodes is skipped without an error. Restoration must also choose between the tools that a selection saved and the tools of a later request, although Pi does not always record a request with a message of the same kind, and compaction copies older tool records forward.

## Decision

- `selectionFields` (`base`, `tools`, `deferred`) must remain backwards-compatible with existing session files, because `decodeSelection` skips entries that fail `selectionSchema` without raising an error; any breaking change silently loses selections saved in older sessions.
- `loadoutRecordedAfter` checks whether any `system` or `assistant` message entry appears after the selection's index. Pi writes a `system` message before a request that changes tools or the prompt, but can omit it when both stay unchanged, so an `assistant` message also proves a request followed the switch. Compaction entries copy earlier tool records and do not match either role, so compaction does not make a pre-selection loadout look newer than the selection.
