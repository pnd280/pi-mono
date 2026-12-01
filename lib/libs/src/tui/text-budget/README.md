# Text budgets

[Shared TUI](../README.md#usage)

Long output must fit a fixed number of rows without slow layout in render loops. Use [`text-budget`](index.ts) to wrap text synchronously and produce single display lines within character budgets.

## Behaviour

- `wrapRows` wraps ANSI-styled text and clamps wide graphemes that cannot fit.
- `pack` puts items on rows, broken only between items, so no row ends with the separator. An oversized item wraps, and a following item can share its final row.
- `wrapHangingRows` wraps a first row beside a marker at one width and the remaining text at another, so continuation rows can take a tree prefix. It consumes each break once and retains explicit blank rows.
- `displayLine` normalises raw text into one compact line from a bounded prefix (2048 UTF-16 code units by default), appending `…` only when it clips.
- Wrapping uses Pi's SGR tracking, so the [terminal text styling rules](../../../docs/tui-terminal-text.md) apply to continuation rows.

## Usage

Reserve the indentation and two connector columns before measuring normalised content:

```ts
import { renderTree } from "@pi-mono/libs/tui/components/tree";
import { wrapRows } from "@pi-mono/libs/tui/text-budget";

const rows = wrapRows(displaySafeText, 76);
const tree = renderTree([{ rows }], { width: 80, indent: 2 });
```

## Caller responsibilities

- Supply normalised text with only SGR styling, except to `displayLine`, which normalises its input. Use [terminal text utilities](../terminal-text/README.md) to normalise raw terminal output.
- Own width, budgets, styling, and exact source retention.
- Reserve tree connector width before measurement.
- Use [text preview layout](../components/text-preview/README.md#behaviour) to wrap complete text cooperatively.

Related: [tree](../components/tree/README.md) owns connector placement, and [diff view](../../../../extensions/pi-tool-display/src/rendering/diff-view/README.md) owns patch selection.
