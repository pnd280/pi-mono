# Announce nested skills in messages, not the system prompt

[pi-nested-instructions](../../README.md)

## Context

Pi has no public API that registers a skill during a session, and not every provider accepts a system prompt that changes during a conversation.

## Decision

- Every nested skill folder registers once, through `resources_discover` at session start, so Pi's commands and pi-skills see the skills from the first prompt.
- A `before_agent_start` filter removes those skills from each run's prompt, except skills that Pi loaded on its own, and a skill listing announces a directory's skills when a tool input reaches it.
- Listings use Pi's `loadSkillsFromDir` and the `indirect` format of `formatSkillsForPrompt`, so parsing and the list format stay Pi's.

## Consequences

The system prompt stays stable for a whole session. An earlier extension that returns `systemPrompt` fixes the prompt before the filter runs, and Pi's base prompt outside a run still lists nested skills.
