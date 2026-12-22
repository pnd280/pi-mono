# Selective-read test coverage for maintainers

[Package](../README.md)

## Must not regress

- **High, integration:** The replacement `read` forwards the caller's `AbortSignal` to Pi's native `read`, so an aborted call stops instead of reading the file.
- **High, e2e:** The transcript shows exactly the source a selected read gave the model, never duplicated or mixed with the selection preview: collapsed, the call line and window; expanded, the source window once.
- **High, e2e:** `tools.read` with a selection in a codemode script returns the source without the selection preview, while a direct call keeps it.

## Implementation constraints

The code cannot carry these reasons.

- Preview text is recognised only through the `details.selectiveRead` marker, never from the text, so unmarked source is never hidden. A malformed marker is reported as invalid, not absent, so the adapter rejects the result instead of rendering the preview as source.
- The read window comes from the marker's executed `offset` and `limit`, not the call arguments: Pi coerces arguments before execution (numeric strings to numbers, fractions truncated), and renderers see them as the model sent them.

## Recheck on a Pi upgrade

No fingerprint, test, or type check covers this reliance on private Pi behaviour.

- `readImageCaption` in `src/result.ts` parses the first line `Read image file <path> [image/<type>]` of the native `read`. It recognises a failed image conversion, which Pi reports as a text block that starts with the caption line, then a newline and a message, with no image block.
