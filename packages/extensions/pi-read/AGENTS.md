# [pi-read](README.md) development

## Constraints

- `pi-read/result` is a contract with the pi-tool-display adapter: change both together, and keep the subpath free of registration, file access, and terminal styling.
- Recognise preview text only through the `details.selectiveRead` marker, never from the text, so unmarked source is never hidden.
- `src/result.ts` recognises Pi's failed image conversion by its `Read image file [image/` text prefix, which no test or fingerprint covers; recheck it when Pi changes the native `read`.
