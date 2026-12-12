# Route summaries without leaking conversation credentials

[pi-smart-compact](../../README.md)

## Context

A rule can send a summary to another provider than the conversation's. Pi prepares summary requests with the conversation provider's key, headers, and environment, and the conversation model is always at hand as a fallback.

## Decision

- A routed summary drops the conversation's pre-resolved credentials and authenticates through the model registry for the configured provider.
- A thinking-only rule also drops them, so the model runtime authenticates the conversation provider itself, including a stored OAuth login.
- When the configured model is unavailable or fails, the compaction fails; it never falls back to the conversation model.
- Routing stays inside Pi's own summariser through private hooks, although Pi offers public routes, because each public route breaks something:
  - A summary supplied from `session_before_compact` skips other extensions' `before_provider_headers` handlers, is saved with `fromHook: true` so the next compaction drops the earlier read-file and modified-file lists, and lets the last handler's summary win.
  - `ctx.compact()` called from `turn_end` aborts the run first.
  - A compaction entry returned from `turn_end` skips `session_before_compact` and `session_compact`, which pi-abort-guard, pi-todo, and pi-subagents rely on.

## Consequences

Conversation credentials never reach a provider the user chose for summaries, and conversation text never reaches a provider the user did not choose. An SDK host with its own stream function gets no pre-resolved credentials for thinking-only summaries.
