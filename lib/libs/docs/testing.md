# Shared-library test coverage for maintainers

[Package](../README.md) · [Testing policy](../../../docs/agents/testing.md#coverage)

This package tests reusable protocols with I/O, scheduling, or terminal output; [utils](../../utils/docs/testing.md) owns other pure helpers, and extensions own feature records, policies, and their SDK integration.

## Must not regress

- **Critical, integration:** Validation launches inherit no user credentials or settings.
- **Critical, integration:** Validation launches enforce private storage and offline environment values even when caller additions disagree.
- **Critical, integration:** When a settings update rejects a section that is not an object, the settings file stays unchanged and the lock is released for a later update.
- **Critical, integration:** Settings updates preserve every JSON key other than the replaced field, including `__proto__` and `constructor`.
- **Critical, integration:** Settings updates follow an existing symlink without replacing the link itself, exclude a concurrent settings update through another alias of the same file, and refuse to write through a dangling link.
- **Critical, integration:** On POSIX filesystems, settings updates preserve existing permission bits even when the writer's umask would mask them, and create a new settings file readable only by its owner.
- **Critical, integration:** Settings updates refuse malformed input or serialised output above 1 MiB before replacing the file.
- **Critical, integration:** Settings sections ignore untrusted project and parent-directory settings, and refuse project saves in an untrusted project.
- **Critical, integration:** Settings section loads never write.
- **Critical, integration:** Settings section saves replace only their field.
- **Critical, integration:** Settings section saves refuse invalid values and held locks without changing the file.
- **Critical, integration:** When a rename fails permanently, or Windows busy-file retries run out, both rename helpers leave the old destination and the source intact.
- **Critical, integration:** Settings section diagnostics show terminal-safe paths, while loads and saves still use the real paths.
- **Critical, integration:** A project skill-reference format overrides the global format only when it comes from the trusted current directory, not an ancestor.
- **Critical, unit:** For complete input snapshots, `displayText` removes terminal escape and control bytes other than normalised whitespace.
- **Critical, unit:** For complete input snapshots, `styledOutput` retains only SGR styling from source terminal controls.
- **Critical, unit:** `highlightCodeSelection` output contains no source terminal commands.
- **Critical, e2e:** The browser calls `remove.run` only after two distinct Delete presses on the same target, and not once the deadline is reached.
- **Critical, e2e:** The browser search box renders no escape or control bytes from pasted text.
- **Critical, e2e:** Closing the browser leaves the editor draft unchanged and returns input focus to the editor.
- **High, integration:** A configured FIFO cannot block the startup reader `readSettingsFile`.

## Not tested

- The [lifecycle](../src/lifecycle/index.ts) coordinator's commit and shutdown ordering is not unit-tested; its synthetic callback-order test did not exercise a real Pi shutdown.
- Shortcut claims, input-chain and prompt-part ordering, the codemode notice, shared custom-view input routing and lifetime, browser paging and pending-search layout, marking of multiple highlight ranges, native hook disposal, Windows rename backoff durations, compile-cache forwarding, and skill-reference format validation are below the severity bar.
- Model-facing schema projection is not tested because consumers reject invalid domain input before side effects, and only live provider checks prove that providers accept a schema.
- Output retention, working-message contributions and ordering, scripted provider streams, and the interactive host and SDK session fixtures are below the severity bar.
- [Coordinator](../src/coordination/index.ts) liveness, coordinator version-mismatch behaviour, working-message command ownership, the timed-confirmation deadline, shared lazy imports, and the worker queue's idle retirement are not tested because no invariant is approved for them yet.
- Other TUI layout and settings-frame presentation are below the severity bar. Use the prompt manager's [presentation scenarios](../../extensions/pi-prompt-manager/docs/validation.md#presentation-preview-or-responsive-mounting) for them.
- Extensions own their collection formats and tool-card policies, and the validation, unreadable-file policy, and scope merge of their `readScopedSections` results.

## Manual checks

Check visual themes and mouse selection with the [terminal checks](../../extensions/pi-tool-display/docs/validation.md#host-interaction-checks).
