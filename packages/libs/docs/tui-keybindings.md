# Keybinding overlap and Pi dispatch limits

[Keybinding normalisation](../src/tui/keybindings/index.ts) · [Shared TUI](../src/tui/)

This guide is for callers who need to know why `resolveKeybindings` skips a key, or why validation rejects one. It records the Pi 1.10.0 dispatch rules that the [keybinding helpers](../src/tui/keybindings/index.ts) model. The [compatibility checklist](pi-compatibility.md#tui) tracks them on Pi upgrades.

## Keys that overlap

`keysOverlap` tells whether one keypress can match two canonical keys, erring towards overlap: equal keys overlap, and so do keys that the legacy-input and Shift-symbol rules below join. `resolveKeybindings` and [lifecycle shortcut claims](../src/lifecycle/coordinator.ts) use it.

### Legacy input aliases

`resolveKeybindings` checks Pi's legacy input aliases against the active terminal protocol and platform. For example, **Escape** and **Ctrl+[** both match an Escape byte, so assigning **Ctrl+[** to an earlier action makes **Escape** unavailable to later actions. This prevents hints from advertising keys that dispatch to an earlier action.

### Shift and symbols

Pi 1.10.0 can match one keypress against both `ctrl++` and `ctrl+shift+=` when the terminal reports `=` as the primary key and `+` as its shifted alternate in the same Kitty keyboard protocol event. `resolveKeybindings` assumes that a symbol binding and any Shift binding of a digit or symbol with the same other modifiers can overlap, and skips the later one. It can skip a binding that does not overlap on the current layout or terminal.

## Keys that Pi cannot dispatch

Pi 1.10.0 cannot dispatch modified Escape. Validation rejects these bindings. `resolveKeybindings` skips them when choosing alternatives, so hints do not advertise unusable keys.

Pi 1.10.0 dispatches modified function keys **F1** to **F12** from the Kitty keyboard protocol and from xterm-style sequences, so validation accepts them. A modified **F3** does not reach Pi in terminals that send it as `ESC [1;<modifier>R`, because Pi does not match that sequence: it has the same form as a cursor position report.

## The plus key

A final `+` names the plus key, as in `+` or `ctrl++`. Pi 1.10.0 dispatches these bindings; `ctrl++` needs the Kitty keyboard protocol or `modifyOtherKeys`.
