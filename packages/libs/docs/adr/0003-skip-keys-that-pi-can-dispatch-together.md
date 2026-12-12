# Skip keys that Pi can dispatch together

[@pi-mono/libs](../../README.md) · [Keybindings](../../src/tui/keybindings/index.ts)

`resolveKeybindings` picks the keys that hints advertise for each action, and `canonicalKeySchema` validates configured shortcuts. Lifecycle shortcut claims use `keysOverlap` too.

## Problem

Pi's dispatcher can match one keypress against two different key names, and it cannot dispatch some keys at all. A hint that names such a key promises an action that runs another action or nothing.

## Decision

### Overlap

- `keysOverlap` errs towards overlap: a later action loses a key that can match an earlier action's key, and the hint never advertises it.
- Legacy input bytes join keys per terminal protocol and platform: **Escape** and **Ctrl+[** both send an Escape byte, so either one taken makes the other unavailable.
- A symbol binding and a Shift binding of a digit or symbol with the same other modifiers overlap, because Pi matches a Kitty event that reports `=` with the shifted alternate `+` against both `ctrl++` and `ctrl+shift+=`. This can skip a key that would not overlap on the current layout.

### Keys Pi cannot dispatch

- Validation rejects modified **Escape**, which Pi cannot dispatch, so no setting can name a dead key.
- Modified **F1** to **F12** and a final `+` (as in `ctrl++`) stay valid: Pi dispatches them, although `ctrl++` needs the Kitty protocol or `modifyOtherKeys`, and a modified **F3** sent as `ESC [1;<modifier>R` never reaches Pi because it looks like a cursor position report.
