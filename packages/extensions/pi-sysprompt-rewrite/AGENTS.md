# [pi-sysprompt-rewrite](README.md) development

## Constraints

These Pi behaviours fail silently when they change, and no test or fingerprint covers them; recheck them on a Pi upgrade.

- Each `match` of the README example matches a line of Pi's `docs` section.
- Pi stores each section except `preamble` as `<name>\n…\n</name>`; `src/rules.ts` strips that wrapper so `^` and `$` match the body.
- The bash and PowerShell guideline is exactly `- You can inspect PI_* environment variables for current model and session details.` on a line of its own in `rules` (`src/docs-collapse.ts`).
- Pi sets `systemPromptOptions.forceSystemPrompt` on the object passed to every `before_agent_start` handler when one returns `systemPrompt`; otherwise the docs collapse writes a file that no request points to.
