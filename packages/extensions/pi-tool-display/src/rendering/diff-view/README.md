# Diff view

[Presentation](../../../docs/presentation.md#diff-viewer)

Showing a patch inside Pi needs rows that fit the terminal and respect expansion budgets. [`renderDiffPanel`](index.ts) renders parsed patches as a full-width panel of terminal rows.

## Behaviour

- The panel shows a split view when the patch has both additions and removals and the width allows it. Otherwise it shows a unified view.
- Replacements align within change blocks, never across context or hunk separators.
- A narrow unified view drops line numbers when fewer than 12 source columns would remain, and then drops the add and remove sign when only one column remains. Compact excerpts too narrow for ellipsis markers show source only.
- The panel sanitises text before highlighting.
- Compact panels show up to 30 changed rows; context rows and structural markers do not count against the 30. A patch or first hunk that fits is shown whole. Otherwise the excerpt keeps up to 2 context rows on each side of a shown change. Expansion includes all supplied hunks.
- Patches remain unmodified.
- Every row is exactly the supplied width.

For padding, theme colours, and the strips that show header rows, hunk numbers, and footer rows, see the [diff viewer layout](../../../docs/presentation.md#layout). The [bounded diff work decision](../../../docs/adr/0004-bound-diff-work-on-and-off-the-main-thread.md#inline-comparison-in-diff-panels) records why the panel bounds inline comparison.

## Usage

```ts
import { highlightCodeBounded } from "@pi-mono/libs/tui/components/code-highlight";

import { parsePatch } from "../patch.ts";
import { renderDiffPanel } from "./diff-view/index.ts";

const parsed = parsePatch(patchText, maxPatchBytes);
const rows =
  parsed === undefined
    ? [theme.fg("muted", "Diff unavailable")]
    : renderDiffPanel(parsed, {
        width,
        expanded,
        expansionHint,
        theme,
        highlight: (source) => highlightCodeBounded(source, { ...limits, path }),
        header: totals,
        footer: notes
      });
```

## Caller responsibilities

- Supply trusted syntax highlighting.
- Own labels, totals, empty and unavailable messages, outcomes, expansion keys, loading, and retention.
- Pass totals and notes as styled header and footer rows.

Related: [`patch.ts`](../../patch.ts) owns patch parsing and patch types; [result patches](../../../docs/renderers.md#result-patches) gives the accepted format. `parsePatch` returns `undefined` for invalid patches and patches over the caller's byte limit.
