# [pi-read](README.md) development

## Constraints

- `pi-read/result` is a contract with the pi-tool-display adapter: change both together, and keep the subpath free of registration, file access, and terminal styling.
- Recognise preview text only through the `details.selectiveRead` marker, never from the text, so unmarked source is never hidden. The preview is the single trailing text block after `sourceBlocks` source blocks; a malformed marker is reported as invalid, not absent, so the adapter rejects the result instead of rendering the preview as source.
- Take the read window from the marker's executed `offset` and `limit`, not the call arguments: Pi coerces arguments before execution (numeric strings to numbers, fractions truncated), and renderers see them as the model sent them.
- `src/result.ts` recognises Pi's failed image conversion by its `Read image file [image/` text prefix, which no test or fingerprint covers; recheck it when Pi changes the native `read`.
