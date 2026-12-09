# Todo test coverage for maintainers

[Package](../README.md) · [Testing policy](../../../../docs/agents/testing.md#coverage)

This package tests session persistence and nested-call exposure through a Pi host, mutation atomicity, replayable snapshots, and metadata prototype safety, while libs and utils own shared algorithms and [tool display](../../pi-tool-display/docs/testing.md) owns todo cards.

## Must not regress

- **Critical, e2e:** A model-issued todo mutation is saved in the session branch, and replaying that branch reconstructs the same tasks and next ID.
- **Critical, e2e:** Nested tool calls can neither discover nor execute `todo`.
- **Critical, unit:** A rejected mutation leaves the tasks and next ID unchanged, including when the result would exceed the serialised snapshot ceiling and when metadata is too deep to inspect safely.
- **Critical, unit:** Returned tool results are detached: mutating objects or nested arrays in them in place cannot change live todo state or later results.
- **Critical, unit:** Replay skips snapshots that are not version 2, whose raw envelope exceeds its budget even through a discarded field, or whose state exceeds the snapshot budget.
- **Critical, unit:** Replay restores the latest valid todo result on the current branch, or empty state if none is valid. A valid-shaped result marked as an error does not replace an earlier valid snapshot.
- **Critical, unit:** An update stores `__proto__` as an own metadata property. A later update with `null` for that key removes it. Both updates leave the metadata object's prototype and the shared `Object` prototype unchanged.

## Not tested

- Snapshot shape, hierarchy and field-limit validation beyond the replay cases above, merged-metadata limits, rejected hierarchy changes, list bounds and rendering, and acceptance at the field limits are below the severity bar.
- Activation rules, the replay hooks on compaction and tree navigation, widget lifecycle and collapse settings, widget layout, widget cleanup, clearing todo activity beside other working-message contributions, and the read-only browser are below the severity bar. The [working-message fixture](validation.md#working-message-fixture) checks cleanup and activity manually.
- Shared TUI layout is checked manually; use the prompt manager's [presentation scenarios](../../pi-prompt-manager/docs/validation.md#presentation-preview-or-responsive-mounting).
- Pi owns its session persistence internals.
