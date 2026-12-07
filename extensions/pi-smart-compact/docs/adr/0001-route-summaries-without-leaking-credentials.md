# Route summaries without leaking conversation credentials

[pi-smart-compact](../../README.md) · [Pi compatibility](../pi-compatibility.md) · [Test coverage](../testing.md)

A rule can send a compaction summary to a configured model or with a configured thinking level. This decision fixes how a rule identifies the trigger of a summary, and how a routed summary request keeps the conversation provider's credentials, headers, and environment away from the request.

## Problem

Pi runs `_runDefaultCompaction` for manual `/compact`, tool-requested compaction, and automatic compaction, and resolves summary authentication through the conversation session's stream and runtime. A routed summary that matched the wrong trigger, or that carried the conversation's pre-resolved credentials, could send conversation text or credentials to a provider that the user did not choose.

## Decision

### Trigger identification

- `classifySummary` identifies the trigger from the abort signal rather than `reason` alone, because manual API calls and tool requests both arrive with `reason: "manual"` while using different controllers: `_compactionAbortController` for manual calls and `_autoCompactionAbortController` for tool requests.

### Credentials

- When a rule configures `model`, the `agent.streamFunction` override deletes `apiKey`, `headers`, and `env` from the request options and dispatches through `overrides.registry.streamSimple`, extending [model and credential isolation](../testing.md#model-and-credential-isolation), because the model registry owns request-time authentication and conversation credentials must never reach the configured provider.
- `summarize.ts` imports `streamSimple` from `@earendil-works/pi-ai/compat` because Pi's `AgentSession` compares `agent.streamFunction` by reference identity with that export of the same entry point.
