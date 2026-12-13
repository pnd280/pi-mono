# Selective-read test coverage for maintainers

[Package](../README.md)

## Must not regress

- **High, integration:** The replacement `read` forwards the caller's `AbortSignal` to Pi's native `read`, so an aborted call stops instead of reading the file.
- **High, e2e:** The transcript shows exactly the source a selected read gave the model, never duplicated or mixed with the selection preview: collapsed, the call line and window; expanded, the source window once.
- **High, e2e:** `tools.read` with a selection in a codemode script returns the source without the selection preview, while a direct call keeps it.
