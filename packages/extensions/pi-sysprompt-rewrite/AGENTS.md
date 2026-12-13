# [pi-sysprompt-rewrite](README.md) development

## Constraints

These Pi behaviours fail silently when they change, and no test or fingerprint covers them; recheck them on a Pi upgrade.

- The PowerShell tool's guideline is exactly the bash guideline's PI_* line, on a line of its own in `rules` (`src/docs-collapse.ts`).
- Pi sets `systemPromptOptions.forceSystemPrompt` on the object passed to every `before_agent_start` handler when one returns `systemPrompt`; otherwise the docs collapse writes a file that no request points to.
