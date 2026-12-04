# Shared-library test coverage for maintainers

[Package](../README.md) · [Testing policy](../../../docs/agents/testing.md#coverage)

This package tests reusable protocols with I/O, scheduling, or terminal output; [utils](../../utils/docs/testing.md) owns other pure helpers, and extensions own feature records, policies, and their SDK integration.

## Must not regress

- **Critical, integration:** Validation launches inherit no user credentials or settings.
- **Critical, integration:** Validation launches enforce private storage and offline environment values even when caller additions disagree.
- **Critical, integration:** When a settings update rejects a section that is not an object, the settings file stays unchanged and the lock is released for a later update.
- **Critical, integration:** Settings updates preserve every JSON key other than the replaced field, including `__proto__` and `constructor`.
- **Critical, integration:** Settings updates follow an existing symlink without replacing the link itself, and exclude a concurrent settings update through another alias of the same file.
- **Critical, integration:** On POSIX filesystems, settings updates preserve existing permission bits even when the writer's umask would mask them.
- **Critical, integration:** Settings updates refuse malformed input or serialised output above 1 MiB before replacing the file.
- **Critical, integration:** Settings sections ignore untrusted project and parent-directory settings, and refuse project saves in an untrusted project.
- **Critical, integration:** Settings section loads never write.
- **Critical, integration:** Settings section saves replace only their field.
- **Critical, integration:** Settings section saves refuse invalid values, malformed sections, and held locks without changing the file.
- **Critical, integration:** Settings section diagnostics show terminal-safe paths, while loads and saves still use the real paths.
- **Critical, integration:** A project skill-reference format overrides the global format only when it is valid and comes from the trusted current directory, not an ancestor.
- **Critical, unit:** For complete input snapshots, `displayText` removes terminal escape and control bytes other than normalised whitespace.
- **Critical, unit:** For complete input snapshots, `styledOutput` retains only SGR styling from source terminal controls.
- **Critical, unit:** `highlightCodeSelection` output contains no source terminal commands, and each range is marked independently.
- **Critical, e2e:** The browser calls `remove.run` only after two distinct Delete presses on the same target before the deadline.
- **Critical, e2e:** The browser search box renders no escape or control bytes from pasted text.
- **Critical, e2e:** In every load order, startup commits run once per `session_start` emission, in ascending rank, after every extension's `session_start` handler.
- **Critical, e2e:** In every load order, every participant's shutdown revoke runs before any participant's shutdown handler awaits.
- **High, e2e:** A model-only tool's declared description has the codemode notice exactly while `codemode` is declared.
- **High, e2e:** A shared custom view receives each owned input once while focused, including controls remapped to transcript paging.
- **High, e2e:** When listener interference invalidates priority routing, a shared custom view disables its priority callbacks, reports the failure once, and leaves host input usable.
- **High, e2e:** Close, abort, and remount of a shared custom view make old callbacks inert, restore host input, and preserve unrelated overlays.
- **High, e2e:** After-close effects of a shared custom view run once, after final closure only.
- **High, e2e:** A browser query edit whose search is still pending renders the same result rows and footer hints as before the edit, until the search completes or the loading notice appears. The user approved this layout invariant as an exception to the severity bar.
- **High, e2e:** In every load order, input-chain observers receive the input before any participant's transform changes it.
- **High, e2e:** In every load order, input-chain transforms run in ascending rank, and each gets the previous result.
- **High, e2e:** A `handled` input-chain result stops the chain.
- **High, e2e:** In every load order, prompt parts are appended after the existing `appendSystemPrompt` text in ascending rank, once per run, and only after every pending hold has settled.
- **High, e2e:** Shortcut claims that overlap, including different spellings of one key, register for no claimant and give one warning per conflict. Other claims register. After a later bind, a key that its claimant dropped or that now overlaps runs no handler.
- **High, integration:** When shared compile caches are enabled and the caller supplies a non-empty `NODE_COMPILE_CACHE`, Pi's launch environment contains the supplied value in place of the shared default. The user approved this invariant as an exception to the severity bar.
- **High, integration:** A configured FIFO cannot block `readSettingsFile` or session startup.
- **High, unit:** `highlightCodeBounded` returns its input unchanged when language detection or input limits prevent highlighting, so callers must supply display-safe text.
- **High, unit:** Native hook disposal leaves later replacements by other owners intact.
- **High, unit:** When one owner replaced a property several times, disposal restores the original property.
- **High, integration:** File renames retry only on Windows and only for `EPERM`, `EACCES`, and `EBUSY`, stop after 10 attempts, and keep the previous target when they fail.

## Not tested

- Model-facing schema projection is not tested because consumers reject invalid domain input before side effects, and only live provider checks prove that providers accept a schema.
- Output retention, working-message contributions and ordering, scripted provider streams, and the interactive host and SDK session fixtures are below the severity bar.
- [Coordinator](../src/coordination/README.md) liveness, coordinator version-mismatch behaviour, working-message command ownership, the timed-confirmation deadline, shared lazy imports, and the worker queue's idle retirement are not tested because no invariant is approved for them yet.
- Other TUI layout and settings-frame presentation are below the severity bar. Use the [shared TUI validation](../src/tui/README.md#validation) for them.
- Extensions own their collection formats and tool-card policies, and the validation, unreadable-file policy, and scope merge of their `readScopedSections` results.

## Manual checks

Check visual themes and mouse selection with the [terminal checks](../../extensions/pi-tool-display/docs/validation.md#host-interaction-checks).
