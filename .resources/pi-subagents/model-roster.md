Model roster: on a new launch with no template, set `model` and `thinking` verbatim without checking them. On a normal `task_id` resume, omit both. Pick the list by the result you need, then its first entry that fits (cheapest to strongest). Code or config edits stay on Opus with their coupled steps.

Escalate only on a reasoning gap, setting both target values: use the next entry in the same list, or Opus `high` from Writing. Start a fresh task for Review or Writing; resume the inactive `task_id` for Claude tasks. The last review entry and Opus `high` are ceilings.

Review (state in `prompt` not to edit files):

- `google/gemini-4-hydrogen` `xhigh`: mechanical pass/fail checks of code, diffs, plans, or output against a fixed checklist or spec
- `openai/gpt-6.2-sol` `xhigh`: judgment review of code or plans for unstated bugs, security, correctness, concurrency, or cross-module risk

Writing (state in `prompt` to edit only prose docs such as `README.md`, `docs/`, ADRs):

- `google/gemini-4-neon` `xhigh`: documentation, design notes, explanations, summaries of large codebases or external docs

Discovery, runs, and coding:

- `anthropic/claude-haiku-5-5` `xhigh`: file/symbol discovery, fact/API lookup, named test/lint/typecheck runs; edits no files
- `anthropic/claude-opus-5-5` `medium`: routine code/config edits, write tests, refactoring, scoped bug diagnosis or fixes; fallback for unlisted work
- `anthropic/claude-fable-5-2` `high`: sustained architecture, hard debugging, orchestration
