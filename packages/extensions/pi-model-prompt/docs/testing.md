# Model-prompt test coverage for maintainers

[Package](../README.md)

## Must not regress

- **Critical, e2e:** Project settings do not supply or override model-prompt rules, even in trusted projects.
- **Critical, e2e:** File warnings sent to `ctx.ui.notify` identify the affected path as plain text with terminal control sequences removed, and settings-validation warnings, including invalid regular expressions, do not echo the supplied invalid keys, values, or patterns.
- **High, e2e:** The extension keeps the existing `systemPromptOptions.appendSystemPrompt` text, including text from `APPEND_SYSTEM.md`, `--append-system-prompt`, or an earlier extension, and adds the selected files after it.
- **High, e2e:** The extension does not add `APPEND_SYSTEM.md` text that Pi didn't load.
- **High, e2e:** The selected model uses its first matching append rule, not a later matching one.
- **High, e2e:** Model switches do not retain previous-model instructions.
- **High, e2e:** After `/reload`, the next prompt uses the edited rules and prompt-file contents.
