# Compaction test coverage for maintainers

[pi-smart-compact](../README.md)

## Must not regress

- **Critical, e2e:** Only valid global or trusted project settings choose the summary provider, and a project rule overrides the global one.
- **Critical, e2e:** Without `applyToManual` or `applyToAuto`, manual and threshold compactions send nothing to the configured summary provider.
- **Critical, e2e:** A configured summary request carries only its own provider's credentials, headers, and base URL, and still receives `before_provider_headers` changes. A thinking-only rule sends no pre-resolved credentials, so a stored OAuth login keeps working.
- **High, e2e:** A missing summary model, failed authentication, or failed summary never falls back to the conversation model.
- **High, e2e:** Summary overrides never change the conversation model or its thinking level, and end with their attempt, also on errors and cancellation.
- **Critical, e2e:** A failed or cancelled requested compaction keeps the existing context and writes no compaction or summary-model entry.
- **High, e2e:** A compaction request pending in one session is never consumed by another session.

## Manual checks

Setup: an interactive session with a real provider and enough conversation for Pi to summarise.

| Do                                                        | Expect                                                                                   |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Ask the model to call `compact` during a multi-step task. | Pi's compaction progress shows, the footer shows `compacted 1×`, and the task continues. |
| Press **Escape** during that compaction.                  | The compaction stops, a cancellation status follows, and the run continues.              |
| Read the summary.                                         | It keeps the requested focus and what the task needs to continue.                        |
