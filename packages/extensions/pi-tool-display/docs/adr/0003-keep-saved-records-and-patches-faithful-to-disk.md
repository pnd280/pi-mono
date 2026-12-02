# Keep saved records and patches faithful to disk

[pi-tool-display](../../README.md) · [Recorded data and replay](../recording.md) · [File mutation observation](../../src/file-mutations/README.md)

Saved call entries and patches outlive the process: forks, copies, and later sessions replay them. This decision records how saved references keep locating their calls, how nested facts find their caller, and how captured source and observed patches describe the bytes on disk rather than the strings that tools were given. [Recorded data and replay](../recording.md) lists which facts are saved.

## Problem

Session history is shared with Pi and survives forks and compaction, so a change to how a saved reference locates its call breaks replay of the records that rely on it. Transcript call IDs can themselves contain `/`, which Pi also uses to join a nested call's ID to its caller's. Node replaces unpaired UTF-16 surrogates when it writes UTF-8, so captured source or a patch from Pi can describe text that differs from the bytes written. Getting these wrong would replay facts against the wrong calls, or save captured source and patches that do not match the file.

## Decision

### Record keys and fields

These rules govern [contracts.ts](../../src/contracts.ts), [metadata.ts](../../src/transcript/metadata.ts), and [session.ts](../../src/transcript/session.ts).

- `messageTimestamp` and `contentIndex` stay on every reference so that `DisplayHistory.messageEntry`, which looks up the assistant entry by timestamp, content index, and `toolCallId`, can still locate calls in the retained tail left behind by compaction.
- `DisplaySession.beginNestedObservation` tries slash-delimited prefixes of Pi's `<caller ID>/<n>` nested call ID from longest to shortest, because transcript call IDs can themselves contain `/`, so the longest matching prefix selects the most specific caller at any nesting depth.

### Patches and captured source

These rules govern [diff.ts](../../src/diff.ts) and [file-mutations/index.ts](../../src/file-mutations/index.ts).

- `performWrite` records `after` by round-tripping `content` through `Buffer.from(content, "utf8").toString("utf8")` when within `maxBytes`, because Node replaces unpaired UTF-16 surrogates when writing UTF-8 and observation must describe the bytes on disk rather than a JavaScript string that cannot be read back (even when a native patch describes the pre-encoding text).
- `observeMutationDefinition` reuses Pi's native `result.details.patch` only when it contains no unpaired surrogates (`!/\p{Surrogate}/u.test(candidate)`), because a patch containing unpaired surrogates describes pre-encoding text rather than the bytes written to disk.
