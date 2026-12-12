# Shared-library test coverage for maintainers

[Package](../README.md)

## Must not regress

- **Critical, integration:** Validation workspaces are private, and launches and in-process environments inherit no user credentials or settings and keep private storage and offline values even when callers pass others.
- **Critical, integration:** Settings updates preserve every other JSON key, including `__proto__` and `constructor`.
- **Critical, integration:** Settings updates refuse malformed input, a non-object root or section, a held lock, and output above 1 MiB, leaving the file unchanged and the lock released.
- **Critical, integration:** Settings updates follow an existing symlink without replacing it, exclude a concurrent update through another alias, and refuse to write through a dangling link.
- **Critical, integration:** On POSIX, settings updates keep existing permission bits and create new files readable only by the owner.
- **Critical, integration:** Scoped settings loads never write, read the project file only in a trusted project and only from the working directory, and leave out an invalid or unreadable section with a warning that names the file, terminal-safe, but never its values.
- **Critical, integration:** When a rename fails permanently, or Windows busy-file retries run out, both rename helpers leave the old destination and the source intact.
- **Critical, unit:** `displayText`, `styledOutput`, and `highlightCodeSelection` never emit terminal controls from their input; `styledOutput` keeps only SGR styling.
- **Critical, e2e:** The browser removes an item only after two distinct Delete presses on it before the deadline.
- **Critical, e2e:** The browser search box renders no escape or control bytes from pasted text, and closing the browser leaves the editor draft unchanged and returns focus to the editor.
- **Critical, e2e:** A working-message order save in an untrusted project offers no project scope and writes only the global settings file; in a trusted project a save changes only the chosen scope's file.
- **High, unit:** `resolveSettingsPath` resolves a Windows settings entry to the file that Pi reads.
- **High, integration:** A configured FIFO cannot block the startup reader `readSettingsFile`.
- **High, e2e:** Every lifecycle revoke runs exactly once, before any cleanup, even when another revoke throws.
- **High, e2e:** A working-message handle from an ended session cannot write into the next session.
