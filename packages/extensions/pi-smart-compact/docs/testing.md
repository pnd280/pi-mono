# Compaction test coverage for maintainers

[Package](../README.md) · [Testing policy](../../../../docs/agents/testing.md#coverage) · [Compatibility and terms](pi-compatibility.md)

This package tests credential and model isolation of summary requests, session ownership of compaction requests, restoration of the native hooks it replaces, and that a failed or cancelled compaction preserves the conversation. Pi owns summarisation and provider behaviour. All automated tests use the in-process SDK and offline providers; none start the Pi CLI.

## Must not regress

- **Critical, e2e:** Only valid settings from global or trusted project scopes select the summary provider and model. A trusted project rule overrides the global rule, and an invalid participating `ext.pi-smart-compact` section disables requested compaction.
- **Critical, e2e:** Manual and threshold compactions under a matching rule without `applyToManual` or `applyToAuto` send no request to the configured summary provider; the conversation provider summarises.
- **Critical, e2e:** Configured summary requests use the selected provider's key, headers, environment, and base URL, not conversation-provider credentials, and still receive `before_provider_headers` changes.
- **Critical, e2e:** A failed model lookup, authentication, or summary generation does not fall back to the conversation model.
- **Critical, e2e:** Summary model and thinking overrides leave the conversation model and its thinking level unchanged.
- **Critical, e2e:** A stream call with a different abort signal during a summary, or a call through a retained stream wrapper after the attempt, uses the conversation model, credentials, and thinking level, not the summary overrides.
- **Critical, e2e:** Temporary summarisation, event, and stream overrides are removed when their attempt exits, including on errors and cancellation, and the prototype hooks are restored when the last session shuts down.
- **Critical, e2e:** A requested compaction that fails or is cancelled after the summary is generated, before Pi appends it, preserves the existing conversation context and writes neither summary-model metadata nor a compaction entry, apart from its outcome status.
- **Critical, e2e:** A tool cannot request compaction through a nested tool call; `compact` is absent from the nested tool list and the call fails.
- **Critical, e2e:** A compaction request pending in one session is not consumed by another session's between-response boundary.
- **High, e2e:** A thinking-only rule sends the summary through Pi's session stream without a pre-resolved key, headers, or environment, so the model runtime can use a stored OAuth login.

## Not tested

- Cancellation with **Escape** while the summary streams, retries, and unexpected native exceptions are below the bar for automated tests. The [manual checks](pi-compatibility.md#manual-checks) cover cancellation with **Escape**.
- Binding disposal across session replacement and reload, and `context_window` activation, are below the severity bar for automated tests.
- Context statuses and their `statusStep` boundaries are below the severity bar.
- Rejection of unsupported Pi versions or conflicting replacements, and rollback of a failed installation are below the bar for automated tests. The [supported boundary](pi-compatibility.md#supported-boundary) describes these checks.
- Virtual-model summary routes and rule-matching precedence within one scope are below the severity bar.
- Footer status, docs-file loading, and the wording and structured output of `context_window` results are below the severity bar.
- Several `compact` calls in one tool batch and summaries supplied by `session_before_compact` hooks are below the severity bar.
- Whether a real model follows the instructions, and stored OAuth logins, are not tested because they need a real provider. The [manual checks](pi-compatibility.md#manual-checks) cover summary quality.
- The [libs settings files](../../../libs/src/settings-file/index.ts) own the parsing and output size limit of settings files, and the exclusion of untrusted-project and parent-directory settings.
- Pi owns threshold detection and the full overflow retry scheduler.
- Interactive mounting and terminal appearance are not tested automatically. The [manual checks](pi-compatibility.md#manual-checks) cover them.
- Pi owns RPC display.
- Undoing Pi's earlier overflow-recovery edits, atomic metadata and compaction writes, and combinations of third-party patches and reloads are not tested, because the extension does not guarantee them. The [compatibility limits](pi-compatibility.md#limitations) explain why.
