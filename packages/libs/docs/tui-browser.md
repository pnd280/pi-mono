# Collection browser interaction details

[Collection browser](../src/tui/components/browser/README.md) · [Shared TUI](../src/tui/README.md)

This guide is for callers who tune search and action timing, remap browser keys, or debug input precedence. The [browser README](../src/tui/components/browser/README.md) has the contracts that every caller needs.

## Searches and pending actions

- The box keeps the spacing you type, and the `search` callback receives one space for each run of whitespace. If the resulting query changes, the previous results and their action hints stay visible until the search completes or the loading message appears, so typing does not redraw the footer or resize the list.
- If that search takes longer than 200 ms, a loading message replaces the results and their action hints.
- Other searches show the loading message at once.
- While a search is pending, only query editing, section switching, and cancellation are available.
- While a removal or selection action is pending, only cancellation is allowed.

## Details and preview

- `details` show below the results for the selected item.
- Details reserve at most half of the rows. The results take the rest, up to 10 rows, and details fill any rows that the results leave. `…` marks detail rows that do not fit.
- The browser wraps `details` synchronously.
- `preview` opens a separate scrollable view. Without it, **Ctrl+P** does not open a preview and has no preview hint.

## Keys

Configured actions take precedence over the fixed keys below, in this order: `copy`, `cancel`, `confirm`, `up`, `down`, `pageUp`, `pageDown`. The [browser controls](../src/tui/components/browser/controls.ts) map them to Pi keybindings.

| Fixed key                 | Action                                      |
| ------------------------- | ------------------------------------------- |
| **Tab**                   | Next section                                |
| **Shift+Tab**             | Previous section                            |
| **Ctrl+P**                | Preview, when the caller supplies `preview` |
| **Delete**, pressed twice | Remove                                      |
| **Alt+Enter**             | Alternate action                            |

### Input routing

- In fullscreen mode, the [browser host](../src/tui/open-browser/README.md) routes resolved browser actions ahead of transcript controls while the inline browser has focus.
- A key already bound to a higher-priority action does not trigger a lower-priority action.
- When a configured action takes a fixed key, the footer shows the fixed action's hint as "<label> unavailable".
- The browser ignores key release events.
- The browser component installs no listeners.

### Edge cases

- Inspection mode needs `preview`. It uses a one-based item index and permits copying, scrolling, and closure, not selection actions.
- Below 40 columns or 10 rows, only cancellation is available.

## Cancellation

**Ctrl+C** never cancels. When no cancel binding remains after validation, exclusion of **Ctrl+C**, and copy-key precedence, construction throws [`requireCancelKey`](../src/tui/keybindings/README.md)'s `MissingCancelKeyError`, which tells the user to fix `tui.select.cancel` and `/reload`.

- Cancel returns from preview to the list, or closes from the list.
- While loading or an action is pending, cancel closes immediately.
- Closing does not undo effects already started by consumer callbacks.
- The footer keeps the back or close hint first when space is limited. A feedback message, such as the deletion confirmation, replaces all hints, including that one.

## Host lifecycle

Only the [browser host](../src/tui/open-browser/index.ts) constructs `Browser`. It does these steps:

1. It starts `browser.activate()` to load the initial section, without waiting for it.
2. It calls `browser.invalidate()` on presentation transitions. This cancels armed deletion without closing the logical browser or aborting preparation.
3. It calls `browser.dispose()` at final closure, not during remounts.
