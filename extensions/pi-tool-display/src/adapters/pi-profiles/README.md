# pi-profiles adapter

[pi-tool-display](../../../README.md) · [Adapter development](../../../docs/adapters.md)

Profile change notices from [`pi-profiles`](../../../../pi-profiles/README.md) appear as compact status rows; see [profile change rows](../../../docs/tools.md#profile-change-rows).

## Compatibility and registration

Profile change notices (`pi-profiles.notice`) use Pi's public message-renderer API with the identifier and details schema exported by [`pi-profiles/notice`](../../../../pi-profiles/src/notice.ts), independent of tool selection and private tool-row hooks. Its [row renderer](../../rendering/status-row.ts) shares the [status-row](../../../docs/tools.md#status-rows) layout with context status rows.

## Validation

Profile change rows are [below the automated test bar](../../../docs/testing.md#not-tested). Follow the [pi-profiles terminal check](../../../docs/validation.md#pi-profiles).
