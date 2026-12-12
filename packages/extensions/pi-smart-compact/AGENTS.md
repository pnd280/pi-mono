# [pi-smart-compact](README.md) development

- An invalid or unreadable settings section makes `compact` unavailable instead of being left out: dropping it could route the summary, and the conversation text, to a provider that the user did not choose ([ADR 0001](docs/adr/0001-route-summaries-without-leaking-credentials.md#consequences)).
- The trigger of a summary is read from Pi's private `_compactionAbortController`, `_autoCompactionAbortController`, and `_agentRunAbortRequested` fields. The fingerprints cover methods, not fields, so check these fields in Pi's `agent-session.js` on every Pi update.
