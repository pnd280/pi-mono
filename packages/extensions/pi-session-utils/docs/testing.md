# Session management test coverage for maintainers

[Package](../README.md) · [Testing policy](../../../../docs/agents/testing.md#coverage)

This package tests session persistence, parent lookup, the startup flag, and the trust and credential boundaries of naming requests. Native hook restoration is not covered directly; this suite checks that the startup flag is not reapplied. [Utils](../../../utils/docs/testing.md) owns shell quoting of suggested commands, and Pi owns session reconstruction, metadata serialisation, later persistence, and provider-specific reasoning mappings.

## Must not regress

- **Critical, e2e:** Untrusted project or ancestor settings cannot choose the outbound naming provider.
- **Critical, e2e:** Provider authentication errors cannot expose credential-bearing error content in naming feedback.
- **Critical, e2e:** Invalid merged naming settings, an unavailable configured model, or an unsupported thinking level prevent naming requests rather than falling back to the active model. After the naming settings are removed and Pi runs `/reload`, prompts and `/sesh auto-name` send no naming request.
- **Critical, integration:** Parent lookup leaves file contents unchanged, including older supported session headers, rejects a missing path or a malformed session header, and rejects an ID that matches more than one session file as ambiguous rather than as not found.
- **Critical, e2e:** `--parent-session` and child creation record exactly one valid parent, without changing it or reapplying the startup flag after reload or child creation. In JSON mode, the session header that Pi prints first on stdout already names the parent.
- **Critical, integration:** The snapshot that `/sesh persist` switches to preserves the parent-session link, the selected history, entry IDs and links, current name and entry labels or their clearing, including changes made on another branch, and source data. It never rewrites an already-saved session.
- **Critical, integration:** A persistence switch error leaves the saved snapshot available for recovery, including when the error occurs after session replacement.
- **Critical, integration:** An explicitly cancelled persistence switch removes only the newly saved snapshot.

## Not tested

- Naming cancellation, supersession, deadlines, session stats for title responses, and the cleanliness of print and JSON output during naming are below the severity bar, because naming only changes the session title.
- Persisting an ephemeral child, creating a child of an unwritten session, combining `--parent-session` with `--continue`, and rejecting oversized parent files are below the bar for automated tests.
- The nonzero exit of the CLI before the prompt when `--parent-session` is invalid is not tested; the [parent lookup tests](../src/parent.test.ts) cover the rejection at the lookup boundary.
- Busy-agent warnings, the command list and its completion, child creation guidance, notification text, title formatting, and request text limits are below the severity bar.
- Rejection of incomplete or thinking-only title responses, title token budgets for virtual models, and the retry policy after tree navigation are below the severity bar. The token budget is a [compatibility check](pi-compatibility.md#generation).
- The [settings-file library](../../../libs/src/settings-file/index.ts) owns settings file encoding and the output size limit.
- Pi owns terminal rendering and provider authentication mechanisms.
- Paid model requests and title quality are not tested because the tests use offline fixture providers.
- Exporting other branches is not tested because `persist` saves only the active branch.
