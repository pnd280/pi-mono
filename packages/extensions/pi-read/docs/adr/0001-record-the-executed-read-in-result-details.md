# Record the executed read in the result details

[pi-read](../../README.md)

The selection preview is appended to Pi's native `read` result as a trailing text block, and renderers, including the pi-tool-display adapter, highlight the selection in the source blocks.

## Problem

Pi coerces tool arguments before execution: numeric strings become numbers and fractional coordinates are truncated. Renderers receive the arguments as the model sent them, so a window or selection read from the arguments can disagree with the read that ran. A renderer that guessed the preview from its text could also hide source that merely looks like a preview.

## Decision

### Preview marker

- `appendPreview` records `sourceBlocks`, the executed `offset` and `limit`, and the parsed selection in `details.selectiveRead`, because only the executed values match the returned source.
- `interpretReadResult` treats a block as the preview only when the marker is valid and the block is the single trailing text block, so a source file can never be hidden by its content.
- A malformed marker is reported as invalid, not as absent, so the adapter can reject the result instead of rendering a preview as source.
